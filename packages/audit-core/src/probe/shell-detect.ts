import type { ShellExecCallSite } from '../types'

/**
 * Source-level shell-sink detection for SRC-SHELL-001.
 *
 * Two passes per file:
 *   1. Collect metadata — imports (does this file import child_process /
 *      execa / subprocess), aliases (`const r = promisify(exec)`), and
 *      whether the file registers an MCP tool handler.
 *   2. Scan for sink calls, extract each call's first argument span via a
 *      balanced-paren walk, decide `literal` vs `dynamic`, and emit a
 *      site with its area (handler / build / test / other).
 *
 * Decisions deliberately kept out of this module:
 *   - severity → SRC-SHELL-001 reads `area`, `hasHandlerContextInFile`,
 *     `firstArgKind`, `hasSanitizer` to decide critical / medium / low
 *   - taint-source downgrade → check inspects `allTaintSources`
 *   - FP suppression for sanitised values → check reads `hasSanitizer`
 *
 * Strings and comments are stripped (to spaces, keeping line numbers
 * stable) before the sink scan so that patchbay's own comment at
 * `probe/directory.ts:167` never produces a critical finding again.
 */

type JsSinkKind = 'js-exec' | 'js-spawn-shell' | 'js-exec-async' | 'js-eval'
type PySinkKind = 'py-subprocess' | 'py-asyncio-shell' | 'py-os-system' | 'py-pty-spawn'

const MAX_SITES_PER_FILE = 200

// Handler-context markers. Fable round 3 GATE-SHELL-02: Round 2 used
// bare tokens (`FastMCP`, `McpServer(`, `@tool`), which matched string
// literals like `[FastMCP]` log prefixes and gave a critical FP on
// `punkpeye/fastmcp` `src/bin/fastmcp.ts`. The RE now requires a real
// REGISTRATION CALL. Match targets:
//   - `.tool(`, `.resource(`, `.prompt(`, `.registerTool(`, `.addTool(`,
//     `.call_tool(`, `.list_tools(` after an identifier (any receiver)
//   - `setRequestHandler(` with a schema argument we recognise
//   - `@<expr>.tool(…)` / `@<expr>.resource(…)` decorator forms
//   - construction `new McpServer(`, `new Server(`, `new FastMCP(` —
//     only when followed by a method chain or `.tool(` registration
//
// The RE must run on STRING-BLANKED text, not raw source. See
// `fileHasHandler` below.
const JS_HANDLER_RE =
  /(?:[A-Za-z_$][\w$]*)\.(?:tool|resource|prompt|registerTool|addTool|setRequestHandler)\s*\(|@\s*[A-Za-z_$][\w$.]*\.(?:tool|resource|prompt)\s*\(/

const PY_HANDLER_RE =
  /@\s*[A-Za-z_][\w.]*\.(?:tool|resource|prompt|call_tool|list_tools)\s*\(|\.(?:add_tool|register_tool|setRequestHandler)\s*\(/

// Build / release / install / command-line paths. A hit here downgrades
// the site to low — but ONLY when the file does not register a handler
// (areaFor checks that first). Fable review GATE-SHELL-01: `tools/` and
// `bin/` are canonical handler locations in MCP servers (e.g.
// `src/tools/foo.ts`), so they are NOT listed here.
//
// Widened after a run over 17 public MCP repositories (2026-12-15): 14 of
// 15 medium findings sat in code a tool call cannot reach — installers,
// setup wizards, CLI sub-commands, codemods, eval harnesses and `scripts/`
// folders of workspace packages. Three shapes:
//   1. a tooling directory at any depth: scripts/, cli/, wizard/, setup/,
//      codemod(s)/, evals/, benchmarks/, installer/
//   2. CI folders at the repo root: .github/, .husky/
//   3. a file named for what it does, at any depth: setup-foo.js,
//      uninstall-server.js, track-installation.js, postinstall.mjs, setup.py
// A word must stand alone as a path segment or start a file name followed
// by a separator, so `src/setup-wizard-tool.ts` matches (3) but
// `src/installer_api/handlers.ts` and `src/builder.ts` do not.
export const BUILD_PATH_RE =
  /(?:^|[\\/])(?:scripts?|cli|wizard|setup|codemods?|evals?|benchmarks?|installer)[\\/]|^(?:\.github|\.husky)(?:[\\/]|$)|(?:^|[\\/])(?:postinstall|preinstall|uninstall|install|setup|release|bump|publish|track)(?:[-_.][\w.-]*)?\.(?:[mc]?js|ts|py)$/i

// Sanitiser call fragments. If the first-arg span contains one of these
// *wrapping* the dynamic part, the check downgrades the site to low/info.
const SANITIZER_RE =
  /\bshlex\.(?:quote|join)\s*\(|\b(?:shellescape|shellEscape|shellQuote)\s*\(|\b(?:shell[- _]?quote)?\.?quote\s*\(|\bNumber\s*\(|\bparseInt\s*\(|\bparseFloat\s*\(/

// ---------- helpers ----------------------------------------------------------

/**
 * Longest template-body / call-body the paren walker is willing to scan.
 * Fable SEC-PROBE-04: without this cap, a hostile 500 KB file with
 * `eval(` repeated takes 60 s. 2 KiB is generous for a real sink body
 * (typical shell commands are 50-200 chars) and keeps a worst-case
 * 500 KB file under 500 ms.
 */
const MAX_TEMPLATE_BODY = 2048

/**
 * Apply blank spans to `src` in one pass, producing an output of the
 * same length. SEC-PROBE-04: the earlier `blank()` was called once per
 * span and rebuilt the full string each time (O(N·L)), which pushed a
 * single 500 KB file past a minute; this single-pass rebuild is O(N).
 */
function applyMarks(src: string, marks: Array<[number, number]>): string {
  if (marks.length === 0) return src
  const parts: string[] = []
  let pos = 0
  for (const [s, e] of marks) {
    if (s > pos) parts.push(src.slice(pos, s))
    const span = src.slice(Math.max(s, pos), e)
    // Blank chars except newlines so line numbers stay stable.
    parts.push(span.replace(/[^\n]/g, ' '))
    pos = e
  }
  if (pos < src.length) parts.push(src.slice(pos))
  return parts.join('')
}

/**
 * True when `prev` is a position in JS source where a `/` would start a
 * regex literal instead of division. Used by the comment stripper
 * (TOK-SHELL-01) so one `/"/g` doesn't desynchronise the rest of the
 * file. Heuristic: a regex follows an operator, a punctuation that
 * opens an expression, the start of the file, or one of a short list
 * of keywords (return, typeof, …). Division follows an identifier,
 * closing paren/bracket, or a number.
 */
function regexCanStartAt(src: string, i: number): boolean {
  // Walk backwards over whitespace.
  let k = i - 1
  while (k >= 0) {
    const c = src.charCodeAt(k)
    if (c === 32 || c === 9 || c === 10 || c === 13) { k--; continue }
    break
  }
  if (k < 0) return true
  const c = src.charCodeAt(k)
  // Operator / punctuation that opens an expression position.
  if (
    c === 40 || c === 44 || c === 61 || c === 58 || c === 59 || c === 91 ||
    c === 33 || c === 38 || c === 124 || c === 63 || c === 123 || c === 125 ||
    c === 43 || c === 45 || c === 42 || c === 37 || c === 94 || c === 126 ||
    c === 60 || c === 62
  ) return true
  // After a keyword like `return`, `typeof`, `delete`, `in`, `of`, `new`, `throw`, `yield`, `await`, `case`.
  // Walk back to collect an identifier suffix.
  let end = k + 1
  let start = k
  while (start >= 0) {
    const cc = src.charCodeAt(start)
    const isIdent = (cc >= 97 && cc <= 122) || (cc >= 65 && cc <= 90) || (cc >= 48 && cc <= 57) || cc === 95 || cc === 36
    if (!isIdent) break
    start--
  }
  if (end - (start + 1) > 0) {
    const word = src.slice(start + 1, end)
    if (
      word === 'return' || word === 'typeof' || word === 'delete' ||
      word === 'in' || word === 'of' || word === 'new' || word === 'throw' ||
      word === 'yield' || word === 'await' || word === 'case' || word === 'do' ||
      word === 'else' || word === 'void' || word === 'instanceof'
    ) return true
  }
  return false
}

/**
 * Walk past a JS regex literal starting at `/` position `i`. Returns the
 * index of the character after the trailing `/` (and its flags), or `i`
 * on failure (treat as division).
 */
function skipRegex(src: string, i: number): number {
  const n = src.length
  let j = i + 1
  let inClass = false
  while (j < n) {
    const c = src.charCodeAt(j)
    if (c === 92 /* \\ */) { j += 2; continue }
    if (c === 10) return i // unterminated regex on a line → treat as division
    if (c === 91 /* [ */) { inClass = true; j++; continue }
    if (c === 93 /* ] */) { inClass = false; j++; continue }
    if (c === 47 /* / */ && !inClass) {
      j++
      // Consume flags (a-zA-Z0-9).
      while (j < n) {
        const cc = src.charCodeAt(j)
        if ((cc >= 97 && cc <= 122) || (cc >= 65 && cc <= 90) || (cc >= 48 && cc <= 57)) { j++; continue }
        break
      }
      return j
    }
    j++
  }
  return i
}

/**
 * Strip JS/TS comments only. Keeps string literals intact so callers
 * that need to inspect import specifiers / string contents (e.g. the
 * import detector) can still read them.
 */
export function stripJsCommentsOnly(src: string): string {
  const n = src.length
  const marks: Array<[number, number]> = []
  let i = 0
  while (i < n) {
    const ch = src.charCodeAt(i)
    if (ch === 47 && i + 1 < n) {
      const next = src.charCodeAt(i + 1)
      if (next === 47) {
        let j = i + 2
        while (j < n && src.charCodeAt(j) !== 10) j++
        marks.push([i, j])
        i = j
        continue
      }
      if (next === 42) {
        let j = i + 2
        while (j < n - 1 && !(src.charCodeAt(j) === 42 && src.charCodeAt(j + 1) === 47)) j++
        const end = Math.min(n, j + 2)
        marks.push([i, end])
        i = end
        continue
      }
      // TOK-SHELL-01: possible regex literal. Skip over its body so a
      // quote char inside it doesn't open a string scan.
      if (regexCanStartAt(src, i)) {
        const after = skipRegex(src, i)
        if (after > i) { i = after; continue }
      }
    }
    if (ch === 34 || ch === 39 || ch === 96) {
      const quote = ch
      let j = i + 1
      while (j < n) {
        const c = src.charCodeAt(j)
        if (c === 92) { j += 2; continue }
        if (quote === 96 && c === 36 && src.charCodeAt(j + 1) === 123) {
          let depth = 1
          j += 2
          while (j < n && depth > 0) {
            const cc = src.charCodeAt(j)
            if (cc === 123) depth++
            else if (cc === 125) depth--
            j++
          }
          continue
        }
        if (c === quote) { j++; break }
        j++
      }
      i = j
      continue
    }
    i++
  }
  return applyMarks(src, marks)
}

/**
 * Strip JS/TS comments AND the interior of string literals (keeping the
 * delimiters and `${…}` interpolation holes so `isLiteralString` on an
 * arg span still decides correctly).
 *
 * Without the string-interior strip the sink regex matched the text
 * "new Function(string)" inside an evidence message: a classic FP.
 * We preserve newlines so line numbers stay stable.
 */
export function stripJsComments(src: string): string {
  const n = src.length
  const marks: Array<[number, number]> = []
  let i = 0
  while (i < n) {
    const ch = src.charCodeAt(i)
    if (ch === 47 /* '/' */ && i + 1 < n) {
      const next = src.charCodeAt(i + 1)
      if (next === 47 /* '/' */) {
        let j = i + 2
        while (j < n && src.charCodeAt(j) !== 10) j++
        marks.push([i, j])
        i = j
        continue
      }
      if (next === 42 /* '*' */) {
        let j = i + 2
        while (j < n - 1 && !(src.charCodeAt(j) === 42 && src.charCodeAt(j + 1) === 47)) j++
        const end = Math.min(n, j + 2)
        marks.push([i, end])
        i = end
        continue
      }
      // TOK-SHELL-01: at a `/`, look back one significant char. In
      // expression position it's a regex literal; skip its body so
      // quotes inside it don't open a string scan.
      if (regexCanStartAt(src, i)) {
        const after = skipRegex(src, i)
        if (after > i) {
          // Blank the regex body (keep the delimiters live) so a sink
          // name inside it doesn't match later. We blank [i+1, after)
          // which includes the body + trailing / + flags.
          marks.push([i, after])
          i = after
          continue
        }
      }
    }
    if (ch === 34 /* " */ || ch === 39 /* ' */ || ch === 96 /* ` */) {
      const quote = ch
      const strStart = i + 1
      let j = i + 1
      let depth = 0
      // Blank string contents so an exec(...) or new Function(...)
      // mentioned inside a string literal does not become a sink match.
      // For template literals we keep the `${ ... }` interpolation holes
      // live so isLiteralString still sees them.
      const stringSpans: Array<[number, number]> = []
      let interiorStart = strStart
      while (j < n) {
        const c = src.charCodeAt(j)
        if (c === 92 /* \\ */) { j += 2; continue }
        if (quote === 96 && c === 36 && src.charCodeAt(j + 1) === 123) {
          // close the current blankable interior span
          if (j > interiorStart) stringSpans.push([interiorStart, j])
          depth = 1
          j += 2
          while (j < n && depth > 0) {
            const cc = src.charCodeAt(j)
            if (cc === 123) depth++
            else if (cc === 125) depth--
            j++
          }
          interiorStart = j
          continue
        }
        if (c === quote) {
          if (j > interiorStart) stringSpans.push([interiorStart, j])
          j++
          break
        }
        j++
      }
      for (const span of stringSpans) marks.push(span)
      i = j
      continue
    }
    i++
  }
  return applyMarks(src, marks)
}

/**
 * Strip Python comments, docstrings, and the INTERIOR of plain string
 * literals. F-string interiors are kept live so `isLiteralString` can
 * decide dynamic vs literal from `{name}` interpolations.
 *
 * Fable round 3 FP-SHELL-07: a Python docstring or plain string
 * mentioning `os.system(cmd)` or `subprocess.run(` produced critical
 * findings because the sink regex matched inside the string body.
 * Triple-quoted literals were ALSO being blanked whole (delimiters
 * included), which caused `subprocess.run("""ls""", shell=True)` to
 * see an empty first arg and class as dynamic. Now:
 *   - comments (`#…`) → blanked (same as before)
 *   - triple-quoted non-f strings → blank INTERIOR, keep `"""..."""`
 *     delimiters so `isLiteralString` can detect them.
 *   - plain non-f strings → blank INTERIOR, keep delimiters.
 *   - f/rf/F strings → keep interior live so `{name}` is detectable.
 */
export function stripPyComments(src: string): string {
  const n = src.length
  const marks: Array<[number, number]> = []
  let i = 0
  while (i < n) {
    const ch = src.charCodeAt(i)
    if (ch === 35 /* # */) {
      let j = i + 1
      while (j < n && src.charCodeAt(j) !== 10) j++
      marks.push([i, j])
      i = j
      continue
    }
    // Look back at optional string prefix (r, b, u, f, rb, rf, fr, br, …) up
    // to 2 chars. Detect f-prefix (interior must stay live).
    const prefixLen = pyStringPrefixLenAt(src, i)
    const prefixHasF = prefixLen > 0 && hasFPrefix(src, i - prefixLen, i)
    const is3q = (q: number) =>
      i + 2 < n && src.charCodeAt(i) === q && src.charCodeAt(i + 1) === q && src.charCodeAt(i + 2) === q
    if (is3q(34) || is3q(39)) {
      const q = ch
      let j = i + 3
      while (j < n - 2 && !(src.charCodeAt(j) === q && src.charCodeAt(j + 1) === q && src.charCodeAt(j + 2) === q)) {
        if (src.charCodeAt(j) === 92) { j += 2; continue }
        j++
      }
      const end = Math.min(n, j + 3)
      if (!prefixHasF) {
        // Blank only the interior, keep both `"""` delimiters so the
        // triple-quote shape is detectable by isLiteralString.
        marks.push([i + 3, Math.max(i + 3, end - 3)])
      }
      i = end
      continue
    }
    if (ch === 34 /* " */ || ch === 39 /* ' */) {
      const quote = ch
      const strStart = i + 1
      let j = strStart
      while (j < n && src.charCodeAt(j) !== quote) {
        if (src.charCodeAt(j) === 92) { j += 2; continue }
        if (src.charCodeAt(j) === 10) break
        j++
      }
      if (!prefixHasF && j > strStart) {
        marks.push([strStart, j])
      }
      i = j + (j < n && src.charCodeAt(j) === quote ? 1 : 0)
      continue
    }
    i++
  }
  return applyMarks(src, marks)
}

/** True if the chars in src[from, to) contain `f` or `F` (string prefix). */
function hasFPrefix(src: string, from: number, to: number): boolean {
  for (let k = from; k < to; k++) {
    const c = src.charCodeAt(k)
    if (c === 102 /* f */ || c === 70 /* F */) return true
  }
  return false
}

/**
 * Return the length (0, 1 or 2) of the Python string prefix immediately
 * before position `i`. Valid prefixes are any case-insensitive combination
 * of r, b, u, f with no repeats, up to 2 chars. Requires the preceding
 * char before the prefix to be a non-identifier char (whitespace, `(`,
 * `,`, `=`, `[`, start of file…) so we don't eat the trailing letters of
 * an identifier.
 */
function pyStringPrefixLenAt(src: string, i: number): number {
  if (i <= 0) return 0
  const isPrefix = (c: number) =>
    c === 114 || c === 82 || c === 98 || c === 66 ||
    c === 117 || c === 85 || c === 102 || c === 70
  const c1 = src.charCodeAt(i - 1)
  if (!isPrefix(c1)) return 0
  const c2 = i >= 2 ? src.charCodeAt(i - 2) : 0
  const sep = (c: number) =>
    c === 0 || c === 32 || c === 9 || c === 10 || c === 13 ||
    c === 40 || c === 44 || c === 61 || c === 91 || c === 123 ||
    c === 58 || c === 59 || c === 43 || c === 45 || c === 42 ||
    c === 37 || c === 124 || c === 38
  if (isPrefix(c2)) {
    // Two-char prefix; check char before it is a separator.
    const c3 = i >= 3 ? src.charCodeAt(i - 3) : 0
    if (sep(c3)) return 2
    return 0
  }
  if (sep(c2)) return 1
  return 0
}

/** Find balanced closing paren for the opening paren at `openIdx`.
 * SEC-PROBE-04: capped at MAX_TEMPLATE_BODY past the open so a bad file
 * with an unclosed `(` can't make this scan to end-of-file. */
function findCloseParen(text: string, openIdx: number): number {
  let depth = 1
  let i = openIdx + 1
  const n = Math.min(text.length, openIdx + MAX_TEMPLATE_BODY)
  while (i < n && depth > 0) {
    const ch = text.charCodeAt(i)
    // Skip strings so a `)` inside a literal does not close the call.
    if (ch === 34 || ch === 39 || ch === 96) {
      const quote = ch
      i++
      let depth2 = 0
      while (i < n) {
        const c = text.charCodeAt(i)
        if (c === 92) { i += 2; continue }
        if (quote === 96 && c === 36 && text.charCodeAt(i + 1) === 123) {
          depth2 = 1
          i += 2
          while (i < n && depth2 > 0) {
            const cc = text.charCodeAt(i)
            if (cc === 123) depth2++
            else if (cc === 125) depth2--
            i++
          }
          continue
        }
        if (c === quote) { i++; break }
        i++
      }
      continue
    }
    if (ch === 40) depth++
    else if (ch === 41) depth--
    if (depth === 0) return i
    i++
  }
  return -1
}

/**
 * Split a call's argument list at top-level commas. Returns the
 * substrings as [start, end] offsets into `text`. Respects strings and
 * nested parens/brackets/braces.
 */
function splitArgs(text: string, startAfterOpen: number, closeIdx: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  let s = startAfterOpen
  let i = startAfterOpen
  let depth = 0
  while (i < closeIdx) {
    const ch = text.charCodeAt(i)
    if (ch === 34 || ch === 39 || ch === 96) {
      const quote = ch
      i++
      while (i < closeIdx) {
        const c = text.charCodeAt(i)
        if (c === 92) { i += 2; continue }
        if (quote === 96 && c === 36 && text.charCodeAt(i + 1) === 123) {
          let d = 1
          i += 2
          while (i < closeIdx && d > 0) {
            const cc = text.charCodeAt(i)
            if (cc === 123) d++
            else if (cc === 125) d--
            i++
          }
          continue
        }
        if (c === quote) { i++; break }
        i++
      }
      continue
    }
    if (ch === 40 || ch === 91 || ch === 123) depth++
    else if (ch === 41 || ch === 93 || ch === 125) depth--
    else if (ch === 44 && depth === 0) {
      out.push([s, i])
      s = i + 1
    }
    i++
  }
  out.push([s, closeIdx])
  return out
}

/** True if `arg` is a plain non-f, non-template string literal with no interpolation. */
export function isLiteralString(arg: string): 'literal' | 'dynamic' {
  const s = arg.trim()
  // Empty or purely whitespace: this happens when a Python triple-quoted
  // string's interior was blanked by stripPyComments but the caller is
  // reading the ORIGINAL text. Treat empty arg as literal — an empty
  // call to a sink is not a user-controlled command.
  if (s.length === 0) return 'literal'
  // Python triple-quoted non-f string: `"""..."""` or `'''...'''`.
  // FP-SHELL-07 (Fable round 3): `subprocess.run("""ls""", shell=True)`
  // used to arrive here with the interior blanked to spaces, and the
  // empty-ish arg was classed dynamic. The Python stripper now keeps
  // the `"""` delimiters, so we can detect the shape directly: the
  // whole arg is the triple-quoted literal (no concat), so literal.
  if (s.startsWith('"""') || s.startsWith("'''")) {
    const q = s.slice(0, 3)
    const closeIdx = s.indexOf(q, 3)
    if (closeIdx === s.length - 3) return 'literal'
    // Interior-blanked but closed somewhere mid-arg (unlikely): treat as dynamic.
    return closeIdx < 0 ? 'literal' : 'dynamic'
  }
  // Template literal: `...` — literal only if the closing backtick is
  // the very last character and no ${ is in the body.
  if (s.startsWith('`')) {
    const close = findMatchingClose(s, 0, 96)
    if (close !== s.length - 1) return 'dynamic'
    const body = s.slice(1, close)
    return body.includes('${') ? 'dynamic' : 'literal'
  }
  // Single or double quoted — FN-SHELL-05: a concatenation like
  // `'a ' + x + ' b'` also starts and ends with `'`, but the matching
  // close quote is NOT the last character. Walk from the opening quote
  // to its match and only accept when that match is the last char of
  // the trimmed arg.
  const first = s.charCodeAt(0)
  if (first === 34 /* " */ || first === 39 /* ' */) {
    const close = findMatchingClose(s, 0, first)
    if (close !== s.length - 1) return 'dynamic'
    return 'literal'
  }
  // Ternary whose both branches are literal strings:
  // `platform === 'win32' ? 'cls' : 'clear'`.
  // FP-SHELL-07: literal-only ternary used to be classed dynamic.
  const ternaryLit = isLiteralTernary(s)
  if (ternaryLit !== null) return ternaryLit
  // Python f-string: f"..." / f'...' / rf"..." / F"..."
  const fmatch = s.match(/^([rbuRBU]{0,2}[fF][rbuRBU]{0,2})\s*(['"])/)
  if (fmatch) {
    const quoteIdx = s.indexOf(fmatch[2]!)
    const quoteCode = fmatch[2]!.charCodeAt(0)
    const close = findMatchingClose(s, quoteIdx, quoteCode)
    if (close !== s.length - 1) return 'dynamic'
    const body = s.slice(quoteIdx + 1, close)
    // Strip escaped `{{` / `}}` and look for a real `{name}` interpolation.
    const stripped = body.replace(/\{\{/g, '').replace(/\}\}/g, '')
    return /\{[A-Za-z_]/.test(stripped) ? 'dynamic' : 'literal'
  }
  // Python / JS plain Unicode / raw string → literal if quoted AND close is last char.
  const rmatch = s.match(/^([rbuRBU]{1,2})\s*(['"])/)
  if (rmatch) {
    const quoteIdx = s.indexOf(rmatch[2]!)
    const quoteCode = rmatch[2]!.charCodeAt(0)
    const close = findMatchingClose(s, quoteIdx, quoteCode)
    if (close !== s.length - 1) return 'dynamic'
    return 'literal'
  }
  // argv list `[…]` — literal if every element is a literal; otherwise dynamic
  if (s.startsWith('[') && s.endsWith(']')) {
    return s.includes('${') || /\{[a-zA-Z_]/.test(s) || /\+/.test(s) ? 'dynamic' : 'literal'
  }
  // Anything else (variable, function call, member access, concat starting
  // with an identifier) → dynamic
  return 'dynamic'
}

/**
 * Classify a possibly-ternary expression. Returns 'literal' when both
 * branches of a top-level `? :` are themselves literal strings
 * (recursively), 'dynamic' when they aren't, or `null` when the input
 * isn't a ternary at all. FP-SHELL-07: literal-only ternary should not
 * downgrade a safe call to dynamic/critical.
 */
function isLiteralTernary(s: string): 'literal' | 'dynamic' | null {
  // Find a top-level `?` — i.e. one not inside strings, parens or braces.
  const qmarkIdx = findTopLevel(s, 0, 63 /* '?' */)
  if (qmarkIdx < 0) return null
  const colonIdx = findTopLevel(s, qmarkIdx + 1, 58 /* ':' */)
  if (colonIdx < 0) return null
  const thenBranch = s.slice(qmarkIdx + 1, colonIdx).trim()
  const elseBranch = s.slice(colonIdx + 1).trim()
  if (!thenBranch || !elseBranch) return null
  const tK = isLiteralString(thenBranch)
  const eK = isLiteralString(elseBranch)
  if (tK === 'literal' && eK === 'literal') return 'literal'
  return 'dynamic'
}

/** Find the first top-level occurrence of char `want` in `s` starting at `from`,
 * skipping strings/backticks and any parens/brackets/braces. */
function findTopLevel(s: string, from: number, want: number): number {
  const n = s.length
  let depth = 0
  let i = from
  while (i < n) {
    const c = s.charCodeAt(i)
    if (c === 34 || c === 39 || c === 96) {
      const q = c
      i++
      while (i < n) {
        const cc = s.charCodeAt(i)
        if (cc === 92) { i += 2; continue }
        if (q === 96 && cc === 36 && s.charCodeAt(i + 1) === 123) {
          let d = 1
          i += 2
          while (i < n && d > 0) {
            const ccc = s.charCodeAt(i)
            if (ccc === 123) d++
            else if (ccc === 125) d--
            i++
          }
          continue
        }
        if (cc === q) { i++; break }
        i++
      }
      continue
    }
    if (c === 40 || c === 91 || c === 123) { depth++; i++; continue }
    if (c === 41 || c === 93 || c === 125) { depth--; i++; continue }
    if (depth === 0 && c === want) return i
    i++
  }
  return -1
}

/**
 * Walk from an opening quote at `from` (char code `quote`: 34, 39 or 96)
 * to its matching close, respecting `\` escapes and (for backtick)
 * `${…}` interpolation holes. Returns the index of the close quote, or
 * -1 if unterminated.
 */
function findMatchingClose(s: string, from: number, quote: number): number {
  const n = s.length
  let i = from + 1
  while (i < n) {
    const c = s.charCodeAt(i)
    if (c === 92 /* \\ */) { i += 2; continue }
    if (quote === 96 && c === 36 && s.charCodeAt(i + 1) === 123) {
      let depth = 1
      i += 2
      while (i < n && depth > 0) {
        const cc = s.charCodeAt(i)
        if (cc === 123) depth++
        else if (cc === 125) depth--
        i++
      }
      continue
    }
    if (c === quote) return i
    i++
  }
  return -1
}

/**
 * Collect interpolated identifiers in a template/f-string. Only the top-
 * level `${…}` or `{…}` is inspected; nested calls are walked only for
 * their first identifier. Capped at a handful of entries per site.
 *
 * FP-SHELL-07 (Fable round 3): also include the first arg itself when
 * it is a bare identifier or member expression (`exec(CMD)`, with CMD a
 * module-level constant). Without this, the all-constant downgrade in
 * the check never applies to bare-constant calls, so a safe
 * `exec(KNOWN_CMD)` stays critical.
 */
function collectTaintSources(firstArg: string): string[] {
  const out: string[] = []
  const s = firstArg.trim()
  // Whole arg is a bare identifier or dotted member access: push it so
  // the check's all-constant rule has something to look at.
  if (/^[A-Za-z_$][\w$.]*$/.test(s)) out.push(s)
  // JS template literal
  const tplRe = /\$\{\s*([A-Za-z_$][\w$.]*)/g
  let m: RegExpExecArray | null
  while ((m = tplRe.exec(s)) !== null && out.length < 10) out.push(m[1]!)
  // Python f-string {…}
  const pyRe = /\{\s*([A-Za-z_][\w.]*)/g
  while ((m = pyRe.exec(s)) !== null && out.length < 10) out.push(m[1]!)
  // JS concat: first `+ identifier` form
  const concatRe = /['"]\s*\+\s*([A-Za-z_$][\w$.]*)/g
  while ((m = concatRe.exec(s)) !== null && out.length < 10) out.push(m[1]!)
  return out
}

function lineOfOffset(text: string, offset: number): number {
  // precomputed? For now just count newlines. The caller runs once per site.
  let line = 1
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++
  return line
}

function snippetAtLine(text: string, line: number): string {
  const lines = text.split('\n')
  return (lines[line - 1] ?? '').trim().slice(0, 240)
}

function areaFor(relPath: string, hasHandler: boolean): ShellExecCallSite['area'] {
  // GATE-SHELL-01: handler context wins over build-path. A file that
  // registers an MCP tool is a handler, whatever the directory name.
  if (hasHandler) return 'handler'
  if (BUILD_PATH_RE.test(relPath)) return 'build'
  return 'other'
}

// ---------- JS detection -----------------------------------------------------

interface JsFileCtx {
  imports: {
    childProcess: boolean
    execa: boolean
    shelljs: boolean
  }
  // Names of local identifiers bound to a shell sink.
  //   const execAsync = promisify(exec)  → { execAsync: 'js-exec' }
  //   const { exec: run } = require('child_process') → { run: 'js-exec' }
  //   const { spawn } = await import('child_process') → { spawn: 'js-spawn-shell' }
  sinkAliases: Map<string, JsSinkKind>
}

function collectJsImports(stripped: string): JsFileCtx {
  const ctx: JsFileCtx = {
    imports: { childProcess: false, execa: false, shelljs: false },
    sinkAliases: new Map(),
  }
  const esmImport = /import\s+(?:(?:[\w*{}\s,]+)\s+from\s+)?['"]([^'"]+)['"]/g
  let m: RegExpExecArray | null
  while ((m = esmImport.exec(stripped)) !== null) {
    const src = m[1]!
    if (src === 'child_process' || src === 'node:child_process') ctx.imports.childProcess = true
    if (src === 'execa' || src.startsWith('execa/')) ctx.imports.execa = true
    if (src === 'shelljs') ctx.imports.shelljs = true
  }
  const cjsRequire = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g
  while ((m = cjsRequire.exec(stripped)) !== null) {
    const src = m[1]!
    if (src === 'child_process' || src === 'node:child_process') ctx.imports.childProcess = true
    if (src === 'execa') ctx.imports.execa = true
    if (src === 'shelljs') ctx.imports.shelljs = true
  }
  // Destructured child_process sink: const { exec, execSync, spawn } = require('child_process')
  const destructRe =
    /(?:const|let|var)\s*\{\s*([^}]*)\}\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*['"]child_process['"]\s*\)/g
  while ((m = destructRe.exec(stripped)) !== null) {
    for (const pair of m[1]!.split(',')) {
      const parts = pair.split(':').map((s) => s.trim())
      const orig = parts[0]
      const local = (parts[1] ?? parts[0] ?? '').trim()
      if (!orig || !local) continue
      if (orig === 'exec' || orig === 'execSync') ctx.sinkAliases.set(local, 'js-exec')
      else if (orig === 'spawn' || orig === 'spawnSync') ctx.sinkAliases.set(local, 'js-spawn-shell')
    }
  }
  // promisify(exec) / promisify(execSync) / promisify(child_process.exec)
  const promRe =
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:(?:util|node:util|[\w$]+)\.)?promisify\s*\(\s*(?:[\w$]+\.)?(exec|execSync|execFile|execFileSync)\s*\)/g
  while ((m = promRe.exec(stripped)) !== null) {
    const alias = m[1]!
    const kind = m[2]!.startsWith('execFile') ? 'js-spawn-shell' : 'js-exec'
    ctx.sinkAliases.set(alias, kind as JsSinkKind)
  }
  // execa destructure: const { execa, execaCommand, $ } = require('execa')
  const execaDestruct = /(?:const|let|var)\s*\{\s*([^}]*)\}\s*=\s*(?:await\s+)?(?:require|import)\s*\(\s*['"]execa['"]\s*\)/g
  while ((m = execaDestruct.exec(stripped)) !== null) {
    for (const pair of m[1]!.split(',')) {
      const parts = pair.split(':').map((s) => s.trim())
      const orig = parts[0]
      const local = (parts[1] ?? parts[0] ?? '').trim()
      if (!orig || !local) continue
      if (orig === 'execa' || orig === 'execaCommand' || orig === 'execaCommandSync' || orig === 'execaSync') {
        ctx.sinkAliases.set(local, 'js-exec-async')
      }
    }
  }
  return ctx
}

export function detectJsSinks(
  text: string,
  relPath: string,
  out: ShellExecCallSite[],
): { hasHandler: boolean; transport: { streamableHttp: boolean; sse: boolean; stdio: boolean } } {
  const commentStripped = stripJsCommentsOnly(text)
  const stripped = stripJsComments(text) // + string interiors blanked
  // GATE-SHELL-02 (Fable round 3): handler marker must match registration
  // CALLS, and the match must run on string-blanked text so a `[FastMCP]`
  // log-line doesn't light up the gate.
  const hasHandler = JS_HANDLER_RE.test(stripped)
  const transport = {
    streamableHttp: /StreamableHTTP(?:Server)?Transport|streamable[-_]http/.test(commentStripped),
    sse: /SSEServerTransport|EventSource|Server-Sent|text\/event-stream/.test(commentStripped),
    stdio: /StdioServerTransport|stdio_server|stdio\.Transport/.test(commentStripped),
  }
  const ctx = collectJsImports(commentStripped)

  // Name set to scan for. We look for the name followed by `(`, then
  // extract the first-arg span via balanced-paren walk.
  const explicitSinks: Record<string, JsSinkKind> = {
    'child_process.exec': 'js-exec',
    'child_process.execSync': 'js-exec',
    'cp.exec': 'js-exec',
    'cp.execSync': 'js-exec',
    'child_process.spawn': 'js-spawn-shell',
    'child_process.spawnSync': 'js-spawn-shell',
    'cp.spawn': 'js-spawn-shell',
    'cp.spawnSync': 'js-spawn-shell',
    'child_process.execFile': 'js-spawn-shell',
    'child_process.execFileSync': 'js-spawn-shell',
    'vm.runInNewContext': 'js-eval',
    'vm.runInThisContext': 'js-eval',
    'vm.runInContext': 'js-eval',
    'shelljs.exec': 'js-exec-async',
    'sh.exec': 'js-exec-async',
    execa: 'js-exec-async',
    execaCommand: 'js-exec-async',
    execaSync: 'js-exec-async',
    execaCommandSync: 'js-exec-async',
  }
  const bareSinks: Record<string, JsSinkKind> = {}
  // Bare `exec(…)` only if file imports child_process.
  if (ctx.imports.childProcess) {
    bareSinks.exec = 'js-exec'
    bareSinks.execSync = 'js-exec'
    bareSinks.spawn = 'js-spawn-shell'
    bareSinks.spawnSync = 'js-spawn-shell'
    bareSinks.execFile = 'js-spawn-shell'
    bareSinks.execFileSync = 'js-spawn-shell'
  }
  // `eval` is a bare sink that requires NO receiver preceding it
  // (FP-SHELL-07 Fable round 3: `redis.eval(args.cmd, 1, 'k')` matched
  // when `eval` was in `explicitSinks` without the negative lookbehind,
  // and `page.$eval(...)` matched when `$` was a sink). We put `eval`
  // in bareSinks so the shared `(?<![\w$.])` lookbehind applies.
  bareSinks.eval = 'js-eval'
  // Add aliases (from promisify + destructure).
  for (const [alias, kind] of ctx.sinkAliases) bareSinks[alias] = kind
  // `new Function(…)`
  const newFnPositions = findNewFunctionCalls(stripped)

  // Build a single search regex for performance, then re-classify by name.
  const explicitNames = Object.keys(explicitSinks).map(escapeRe).join('|')
  const bareNames = Object.keys(bareSinks).map(escapeRe).join('|')
  const parts: string[] = []
  if (explicitNames) parts.push(`(?:${explicitNames})`)
  if (bareNames) parts.push(`(?<![\\w$.])(?:${bareNames})`)
  if (parts.length === 0 && newFnPositions.length === 0) return { hasHandler, transport }

  if (parts.length > 0) {
    const scanRe = new RegExp(`\\b(${parts.join('|')})\\s*\\(`, 'g')
    let m: RegExpExecArray | null
    while ((m = scanRe.exec(stripped)) !== null) {
      if (out.length >= MAX_SITES_PER_FILE) break
      const name = m[1]!
      const kind = explicitSinks[name] ?? bareSinks[name]
      if (!kind) continue
      const openIdx = stripped.indexOf('(', m.index + name.length)
      if (openIdx < 0) continue
      const closeIdx = findCloseParen(stripped, openIdx)
      if (closeIdx < 0) continue
      const args = splitArgs(stripped, openIdx + 1, closeIdx)
      const first = args[0]
      if (!first) continue
      const firstSrc = stripped.slice(first[0], first[1])
      if (firstSrc.length > MAX_TEMPLATE_BODY) continue // skip adversarial template
      const firstArgKind = isLiteralString(firstSrc)
      // Specialisation: spawn/execFile without a shell option on a literal
      // program and only an argv list is safe, not a sink. We flag it only
      // when (a) program is /bin/sh | bash | zsh with argv containing -c
      // and a dynamic value, or (b) options object (any later arg) has
      // `shell: true` (truthy) and some argument is dynamic.
      if (kind === 'js-spawn-shell') {
        const sinkShape = decideSpawnShape(firstSrc, args.map(([s, e]) => stripped.slice(s, e)))
        if (sinkShape === 'safe') continue
        if (sinkShape === 'literal' && firstArgKind === 'literal') continue
      }
      // `exec` / `execSync` / aliases: require dynamic first arg.
      if ((kind === 'js-exec' || kind === 'js-exec-async') && firstArgKind === 'literal') continue
      if (kind === 'js-eval' && firstArgKind === 'literal') continue
      const line = lineOfOffset(text, m.index)
      const taintList = collectTaintSources(firstSrc)
      const area = areaFor(relPath, hasHandler)
      const hasSanitizer = SANITIZER_RE.test(firstSrc)
      out.push({
        path: relPath,
        line,
        kind,
        snippet: snippetAtLine(text, line),
        area,
        firstArgKind,
        hasHandlerContextInFile: hasHandler,
        hasSanitizer: hasSanitizer || undefined,
        taintSource: taintList[0],
        allTaintSources: taintList.length > 0 ? taintList : undefined,
      })
    }
  }
  for (const idx of newFnPositions) {
    if (out.length >= MAX_SITES_PER_FILE) break
    const openIdx = stripped.indexOf('(', idx)
    if (openIdx < 0) continue
    const closeIdx = findCloseParen(stripped, openIdx)
    if (closeIdx < 0) continue
    const args = splitArgs(stripped, openIdx + 1, closeIdx)
    const last = args[args.length - 1]
    if (!last) continue
    const lastSrc = stripped.slice(last[0], last[1])
    if (isLiteralString(lastSrc) === 'literal') continue
    const line = lineOfOffset(text, idx)
    out.push({
      path: relPath,
      line,
      kind: 'js-eval',
      snippet: snippetAtLine(text, line),
      area: areaFor(relPath, hasHandler),
      firstArgKind: 'dynamic',
      hasHandlerContextInFile: hasHandler,
    })
  }
  return { hasHandler, transport }
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function findNewFunctionCalls(stripped: string): number[] {
  const re = /\bnew\s+Function\s*\(/g
  const out: number[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(stripped)) !== null) out.push(m.index)
  return out
}

/**
 * Decide spawn / execFile shape:
 *   - `safe` → argv list with no shell: true; e.g. spawn('git', ['status'])
 *   - `literal` → shell:true present but first arg is a literal: skip (not an injection)
 *   - `sink` → shell interpretation + dynamic value somewhere
 */
function decideSpawnShape(firstSrc: string, allArgs: string[]): 'safe' | 'literal' | 'sink' {
  const rest = allArgs.slice(1).join(' ')
  const hasShellTrue = /\bshell\s*:\s*(?:true|['"][^'"]*['"]|process\.\w+)/.test(rest)
  // sh/bash + -c argv shape: spawn('sh', ['-c', cmd])
  const isShellProgram = /^['"](?:\/bin\/)?(?:sh|bash|zsh|cmd(?:\.exe)?|powershell|pwsh)['"]$/.test(firstSrc.trim())
  if (isShellProgram) {
    const argv = allArgs[1] ?? ''
    if (/\[\s*['"](?:-l?c|\/c|-Command)['"]/.test(argv)) {
      // check the item after -c
      const dashCItem = argv.match(/\[\s*['"](?:-l?c|\/c|-Command)['"]\s*,\s*([^,\]]+)/)
      if (dashCItem && isLiteralString(dashCItem[1]!) === 'dynamic') return 'sink'
      return 'literal'
    }
  }
  if (hasShellTrue) {
    // dynamic anywhere in args → sink
    for (const a of allArgs) if (isLiteralString(a) === 'dynamic') return 'sink'
    return 'literal'
  }
  return 'safe'
}

// ---------- Python detection -------------------------------------------------

export function detectPySinks(
  text: string,
  relPath: string,
  out: ShellExecCallSite[],
): { hasHandler: boolean; transport: { streamableHttp: boolean; sse: boolean; stdio: boolean } } {
  const stripped = stripPyComments(text)
  const hasHandler = PY_HANDLER_RE.test(stripped)
  const transport = {
    streamableHttp: /streamable_http|StreamableHTTPSessionManager|streamable-http/.test(stripped),
    sse: /from\s+mcp\.server\.sse\b|SseServerTransport|text\/event-stream/.test(stripped),
    stdio: /from\s+mcp\.server\.stdio\b|stdio_server/.test(stripped),
  }

  interface PyPattern { re: RegExp; kind: PySinkKind; needsShellKw: boolean; firstArgIdx: number }
  const patterns: PyPattern[] = [
    { re: /\bsubprocess\.(?:run|call|check_call|check_output|Popen)\s*\(/g, kind: 'py-subprocess', needsShellKw: true, firstArgIdx: 0 },
    { re: /\bsubprocess\.(?:getoutput|getstatusoutput)\s*\(/g, kind: 'py-subprocess', needsShellKw: false, firstArgIdx: 0 },
    { re: /\bos\.(?:system|popen)\s*\(/g, kind: 'py-os-system', needsShellKw: false, firstArgIdx: 0 },
    { re: /\basyncio\.create_subprocess_shell\s*\(/g, kind: 'py-asyncio-shell', needsShellKw: false, firstArgIdx: 0 },
    // FP-SHELL-07 (Fable round 3): `pty.fork()` takes no arguments
    // and must not be reported. Only `pty.spawn(...)` with a dynamic
    // first arg is a shell sink.
    { re: /\bpty\.spawn\s*\(/g, kind: 'py-pty-spawn', needsShellKw: false, firstArgIdx: 0 },
  ]
  // `from subprocess import run` / `from subprocess import run as sh`
  const bareRunAliases = new Set<string>()
  const importFrom = /from\s+subprocess\s+import\s+([^\n]+)/g
  let m: RegExpExecArray | null
  while ((m = importFrom.exec(stripped)) !== null) {
    for (const part of m[1]!.split(',')) {
      const parts = part.trim().split(/\s+as\s+/)
      const orig = parts[0]!.trim()
      const local = (parts[1] ?? parts[0]!).trim()
      if (['run', 'call', 'check_call', 'check_output', 'Popen', 'getoutput', 'getstatusoutput'].includes(orig)) {
        bareRunAliases.add(local)
      }
    }
  }
  if (bareRunAliases.size > 0) {
    const names = [...bareRunAliases].map(escapeRe).join('|')
    patterns.push({
      re: new RegExp(`\\b(?<![\\w.])(?:${names})\\s*\\(`, 'g'),
      kind: 'py-subprocess',
      needsShellKw: true,
      firstArgIdx: 0,
    })
  }
  for (const pat of patterns) {
    pat.re.lastIndex = 0
    while ((m = pat.re.exec(stripped)) !== null) {
      if (out.length >= MAX_SITES_PER_FILE) break
      const openIdx = stripped.indexOf('(', m.index)
      if (openIdx < 0) continue
      const closeIdx = findCloseParen(stripped, openIdx)
      if (closeIdx < 0) continue
      const span = stripped.slice(openIdx + 1, closeIdx)
      if (span.length > MAX_TEMPLATE_BODY) continue
      const args = splitArgs(stripped, openIdx + 1, closeIdx)
      // FP-SHELL-07 (Fable round 3): `shell=True` nested inside a
      // called function argument must not attach to the outer call.
      // Check `shell=True` only at ARG DEPTH 0 (as its own kwarg).
      if (pat.needsShellKw) {
        const hasShellTrue = args.some(([s2, e2]) => /^\s*shell\s*=\s*True\s*$/.test(stripped.slice(s2, e2)))
        if (!hasShellTrue) continue
      }
      const first = args[pat.firstArgIdx]
      if (!first) continue
      const firstSrc = stripped.slice(first[0], first[1]).trim()
      // FP-SHELL-07: pty.fork() and other no-arg calls (first arg empty)
      // are not sinks.
      if (firstSrc.length === 0) continue
      const firstArgKind = isLiteralString(firstSrc)
      if (firstArgKind === 'literal') continue
      const line = lineOfOffset(text, m.index)
      const taintList = collectTaintSources(firstSrc)
      const area = areaFor(relPath, hasHandler)
      const hasSanitizer = SANITIZER_RE.test(firstSrc)
      out.push({
        path: relPath,
        line,
        kind: pat.kind,
        snippet: snippetAtLine(text, line),
        area,
        firstArgKind,
        hasHandlerContextInFile: hasHandler,
        hasSanitizer: hasSanitizer || undefined,
        taintSource: taintList[0],
        allTaintSources: taintList.length > 0 ? taintList : undefined,
      })
    }
  }
  return { hasHandler, transport }
}
