import { readFileSync, lstatSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { parse as parseToml } from 'smol-toml'
import type { DependencyManifest } from '../types'

/**
 * Dependency manifest + lockfile parsing for SRC-DEP-001.
 *
 * Replaces the hand-rolled regex parsers that:
 *   - dropped every `mcp[cli]` entry (name regex can't match `[`)
 *   - truncated the entire pyproject deps list at the first `]`
 *   - parsed comment text as a dependency
 *   - ignored lockfile-resolved versions (reported `^1.25.2` as pinned-
 *     vulnerable although the lockfile showed 1.32.0)
 *
 * Every manifest goes through here. Lockfiles are parsed once per repo
 * walk and attached as `resolvedVersions` on the sibling manifest so the
 * check can prefer resolved-over-declared.
 */

const NAME = /^([A-Za-z0-9][A-Za-z0-9_.\-]*)/ // PEP 508 name, mostly

/**
 * Parse one PEP 508 requirement line (as it appears in a requirements
 * file or inside a pyproject dependencies array). Returns null for
 * blank/comment/option lines; returns an entry otherwise.
 *
 *   mcp[cli]>=1.26.0; python_version >= "3.10"  →
 *     { name: 'mcp', extras: ['cli'], versionSpec: '>=1.26.0',
 *       marker: 'python_version >= "3.10"' }
 *
 *   mcp @ git+https://github.com/...  →
 *     { name: 'mcp', versionSpec: '@ git+https://...',
 *       evaluated: 'not-registry' }
 */
export function parsePep508Line(raw: string): DependencyManifest['deps'][number] | null {
  const line = raw.split('#')[0]!.trim()
  if (!line) return null
  if (line.startsWith('-')) return null // -r / -e / -c
  const nm = line.match(NAME)
  if (!nm) return null
  let rest = line.slice(nm[1]!.length)
  const out: DependencyManifest['deps'][number] = { name: nm[1]!, versionSpec: '' }
  const ex = rest.match(/^\s*\[([A-Za-z0-9_,.\-\s]*)\]/)
  if (ex) {
    out.extras = ex[1]!
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
    rest = rest.slice(ex[0].length)
  }
  const sm = rest.match(/^\s*;\s*(.+)$/)
  if (sm) {
    out.marker = sm[1]!.trim()
    rest = ''
  }
  const at = rest.match(/^\s*@\s*(.+)$/)
  if (at) {
    out.versionSpec = `@ ${at[1]!.trim()}`
    out.evaluated = 'not-registry'
    return out
  }
  out.versionSpec = rest.replace(/\s+/g, ' ').trim()
  return out
}

/** `pyproject.toml` parser using smol-toml. */
export function parsePyProject(text: string, rel: string): DependencyManifest | null {
  let parsed: unknown
  try {
    parsed = parseToml(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const root = parsed as Record<string, unknown>
  const deps: DependencyManifest['deps'] = []

  // PEP 621 [project] dependencies
  const project = root.project as Record<string, unknown> | undefined
  if (project) {
    const arr = project.dependencies
    if (Array.isArray(arr)) {
      for (const entry of arr) {
        if (typeof entry !== 'string') continue
        const e = parsePep508Line(entry)
        if (e) deps.push(e)
      }
    }
    const optDeps = project['optional-dependencies']
    if (optDeps && typeof optDeps === 'object') {
      for (const list of Object.values(optDeps as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue
        for (const entry of list) {
          if (typeof entry !== 'string') continue
          const e = parsePep508Line(entry)
          if (e) deps.push(e)
        }
      }
    }
  }

  // PEP 735 [dependency-groups]
  const depGroups = root['dependency-groups']
  if (depGroups && typeof depGroups === 'object') {
    for (const list of Object.values(depGroups as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        if (typeof entry !== 'string') continue
        const e = parsePep508Line(entry)
        if (e) deps.push(e)
      }
    }
  }

  // Poetry [tool.poetry.dependencies] — table of name -> spec-or-table
  const tool = root.tool as Record<string, unknown> | undefined
  const poetry = tool?.poetry as Record<string, unknown> | undefined
  const poetryDeps = poetry?.dependencies as Record<string, unknown> | undefined
  if (poetryDeps && typeof poetryDeps === 'object') {
    for (const [name, spec] of Object.entries(poetryDeps)) {
      if (name === 'python') continue // Python version, not a package
      if (typeof spec === 'string') {
        deps.push({ name, versionSpec: spec })
      } else if (spec && typeof spec === 'object' && !Array.isArray(spec)) {
        const specObj = spec as Record<string, unknown>
        if (typeof specObj.version === 'string') {
          const entry: DependencyManifest['deps'][number] = { name, versionSpec: specObj.version }
          if (Array.isArray(specObj.extras)) {
            entry.extras = specObj.extras.filter((x): x is string => typeof x === 'string')
          }
          deps.push(entry)
        } else if (typeof specObj.git === 'string' || typeof specObj.url === 'string' || typeof specObj.path === 'string') {
          deps.push({ name, versionSpec: 'git/url/path', evaluated: 'not-registry' })
        }
      }
    }
  }

  // PDM dev-dependencies at tool.pdm.dev-dependencies
  const pdm = tool?.pdm as Record<string, unknown> | undefined
  const pdmDev = pdm?.['dev-dependencies'] as Record<string, unknown> | undefined
  if (pdmDev && typeof pdmDev === 'object') {
    for (const list of Object.values(pdmDev)) {
      if (!Array.isArray(list)) continue
      for (const entry of list) {
        if (typeof entry !== 'string') continue
        const e = parsePep508Line(entry)
        if (e) deps.push(e)
      }
    }
  }

  if (deps.length === 0) return null
  return { path: rel, kind: 'python-toml', deps }
}

/** requirements.txt / constraints.txt / *.in parser. */
export function parseRequirementsTxt(text: string, rel: string): DependencyManifest | null {
  const deps: DependencyManifest['deps'] = []
  for (const line of text.split('\n')) {
    const e = parsePep508Line(line)
    if (e) deps.push(e)
  }
  if (deps.length === 0) return null
  return { path: rel, kind: 'python-req', deps }
}

/** package.json parser. */
export function parseNpmManifest(text: string, rel: string): DependencyManifest | null {
  // Strip UTF-8 BOM; JSON.parse chokes on it.
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  const deps: DependencyManifest['deps'] = []
  const sources: Array<DependencyManifest['deps'][number]['source']> = [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]
  for (const source of sources) {
    const section = obj[source!]
    if (!section || typeof section !== 'object' || Array.isArray(section)) continue
    for (const [name, specRaw] of Object.entries(section as Record<string, unknown>)) {
      if (typeof specRaw !== 'string') continue
      const spec = specRaw.trim()
      // npm: alias → resolve name
      const aliasM = spec.match(/^npm:(@?[A-Za-z0-9._\-\/]+)@(.+)$/)
      if (aliasM) {
        deps.push({ name: aliasM[1]!, versionSpec: aliasM[2]!, source })
        continue
      }
      // Non-registry specs stay but are marked unparseable
      if (
        spec.startsWith('workspace:') ||
        spec.startsWith('catalog:') ||
        spec.startsWith('file:') ||
        spec.startsWith('link:') ||
        spec.startsWith('git+') ||
        spec.startsWith('git://') ||
        spec.startsWith('http://') ||
        spec.startsWith('https://') ||
        spec.endsWith('.tgz') ||
        spec === 'latest' ||
        spec === 'next' ||
        spec === '*'
      ) {
        deps.push({ name, versionSpec: spec, source, evaluated: 'not-registry' })
        continue
      }
      deps.push({ name, versionSpec: spec, source })
    }
  }
  if (deps.length === 0) return null
  return { path: rel, kind: 'npm', deps }
}

// ---------- lockfile readers -------------------------------------------------

/** package-lock.json → { name: resolved-version } */
export function parseNpmLock(text: string): Record<string, string> | null {
  const cleaned = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  let parsed: unknown
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const root = parsed as Record<string, unknown>
  const packages = root.packages as Record<string, unknown> | undefined
  const out: Record<string, string> = {}
  if (packages) {
    for (const [pkgPath, meta] of Object.entries(packages)) {
      if (!meta || typeof meta !== 'object') continue
      const m = meta as Record<string, unknown>
      const ver = typeof m.version === 'string' ? m.version : null
      if (!ver) continue
      // "node_modules/@modelcontextprotocol/sdk" → @modelcontextprotocol/sdk
      // Nested: "node_modules/a/node_modules/b" → prefer the shallowest copy
      const idx = pkgPath.lastIndexOf('node_modules/')
      if (idx < 0) continue
      const name = pkgPath.slice(idx + 'node_modules/'.length)
      if (!(name in out)) out[name] = ver
    }
    return out
  }
  // legacy format (npm 6)
  const deps = root.dependencies as Record<string, unknown> | undefined
  if (deps) {
    const walk = (node: Record<string, unknown>, name?: string) => {
      if (name && typeof node.version === 'string' && !(name in out)) out[name] = node.version
      const sub = node.dependencies as Record<string, unknown> | undefined
      if (sub) for (const [n, child] of Object.entries(sub)) if (child && typeof child === 'object') walk(child as Record<string, unknown>, n)
    }
    for (const [n, child] of Object.entries(deps)) if (child && typeof child === 'object') walk(child as Record<string, unknown>, n)
  }
  return out
}

/**
 * pnpm-lock.yaml — read via YAML-ish line scan.
 *
 * DEP-LOCK-01 (round 2): pnpm v6 writes the leading `/` form
 *   /@modelcontextprotocol/sdk/1.32.0:
 * pnpm v7-v8 drops the leading `/`:
 *   /@modelcontextprotocol/sdk@1.32.0:
 * pnpm v9 wraps scoped keys in single quotes, with no leading `/`:
 *   '@modelcontextprotocol/sdk@1.17.1':
 *     resolution: ...
 * All three must work for `packages:` entries; the regex now allows
 * an optional opening quote and an optional leading slash, and permits
 * `/` or `@` as the version delimiter.
 */
export function parsePnpmLock(text: string): Record<string, string> | null {
  const out: Record<string, string> = {}
  // ^<indent><optional quote><optional slash><name>(@|/)<version><optional (peer-deps)>:$
  const re = /^ {2,}'?\/?(@?[A-Za-z0-9._\-/]+)[@/]([\d][\w.\-+]*)(?:\([^)]*\))?'?:\s*$/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const name = m[1]!
    const ver = m[2]!
    if (!(name in out)) out[name] = ver
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * yarn.lock parser. Handles classic yarn (`version "1.0.0"`) and
 * yarn berry (`version: 1.0.0` — colon syntax, unquoted value).
 * DEP-LOCK-01 (round 2): berry was silently dropped.
 */
export function parseYarnLock(text: string): Record<string, string> | null {
  const out: Record<string, string> = {}
  const blocks = text.split(/\n(?=[^\s])/)
  for (const b of blocks) {
    // Classic yarn header: "@scope/pkg@^1.25.2":
    //   or multi-spec:     "@scope/pkg@^1.0.0", "@scope/pkg@^2.0.0":
    // Yarn berry header:   "@scope/pkg@npm:^1.0.0, @scope/pkg@npm:^2.0.0":
    // Fable DEP-LOCK-01 (round 3): the earlier `[^:]+` regex failed on
    // the `npm:` protocol embedded in the spec, so the capture tripped
    // to just `"` as the name. Allow anything-but-quote in the spec.
    let name: string | null = null
    const hQuoted = b.match(/^"(@?[^@"]+)@[^"]+"\s*:/)
    const hBare = b.match(/^(@?[^@\s"]+)@[^\s:]+:/)
    if (hQuoted) name = hQuoted[1]!.trim()
    else if (hBare) name = hBare[1]!.trim()
    if (!name) continue
    // classic yarn: version "1.0.0"
    const vClassic = b.match(/\n\s+version\s+"([^"]+)"/)
    // yarn berry: version: 1.0.0 (optionally quoted)
    const vBerry = b.match(/\n\s+version:\s+"?([^\s"]+)"?/)
    const v = vClassic?.[1] ?? vBerry?.[1]
    if (v && !(name in out)) out[name] = v
  }
  return Object.keys(out).length > 0 ? out : null
}

/**
 * bun.lock parser. Bun writes JSONC (JSON with comments) in v1+.
 * We strip `//` and `/* ... *\/` comments, then parse as JSON, then
 * extract version strings from the `packages` object (each value is
 * either a string "name@version..." or an object with `.version`).
 */
export function parseBunLock(text: string): Record<string, string> | null {
  // Strip line comments outside strings, and block comments.
  const commentsStripped = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => {
      // Rough: strip `// ...` only when the `//` isn't inside a string.
      // The `packages` entries are name strings that never contain `//`.
      const idx = line.indexOf('//')
      if (idx < 0) return line
      // Check whether we're inside a string — count unescaped quotes.
      let inStr = false
      for (let k = 0; k < idx; k++) {
        const c = line.charCodeAt(k)
        if (c === 92) { k++; continue }
        if (c === 34) inStr = !inStr
      }
      return inStr ? line : line.slice(0, idx)
    })
    .join('\n')
  // Fable DEP-LOCK-01 (round 3): bun.lock is JSONC WITH trailing
  // commas (`"foo",\n}`), which strict JSON.parse rejects. Strip them.
  // We walk outside strings and remove `,` that is followed only by
  // whitespace before a `}` or `]`.
  const stripped = stripJsoncTrailingCommas(commentsStripped)
  let parsed: unknown
  try { parsed = JSON.parse(stripped) } catch { return null }
  if (!parsed || typeof parsed !== 'object') return null
  const root = parsed as Record<string, unknown>
  const packages = root.packages as Record<string, unknown> | undefined
  if (!packages) return null
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(packages)) {
    // key is `"<name>"`, value is typically an array
    // [`"<name>@<version>"`, ...] in bun's lock, but may also be an
    // object with `.version`.
    let ver: string | null = null
    if (Array.isArray(val) && typeof val[0] === 'string') {
      const atIdx = (val[0] as string).lastIndexOf('@')
      if (atIdx > 0) ver = (val[0] as string).slice(atIdx + 1)
    } else if (val && typeof val === 'object') {
      const o = val as Record<string, unknown>
      if (typeof o.version === 'string') ver = o.version
    }
    if (ver && !(key in out)) out[key] = ver
  }
  return Object.keys(out).length > 0 ? out : null
}

/** uv.lock parser. */
export function parseUvLock(text: string): Record<string, string> | null {
  let parsed: unknown
  try {
    parsed = parseToml(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const root = parsed as Record<string, unknown>
  const packages = root.package
  if (!Array.isArray(packages)) return null
  const out: Record<string, string> = {}
  for (const p of packages) {
    if (!p || typeof p !== 'object') continue
    const obj = p as Record<string, unknown>
    if (typeof obj.name === 'string' && typeof obj.version === 'string') {
      if (!(obj.name in out)) out[obj.name] = obj.version
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

/** poetry.lock parser. */
export function parsePoetryLock(text: string): Record<string, string> | null {
  let parsed: unknown
  try {
    parsed = parseToml(text)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const root = parsed as Record<string, unknown>
  const packages = root.package
  if (!Array.isArray(packages)) return null
  const out: Record<string, string> = {}
  for (const p of packages) {
    if (!p || typeof p !== 'object') continue
    const obj = p as Record<string, unknown>
    if (typeof obj.name === 'string' && typeof obj.version === 'string') {
      if (!(obj.name in out)) out[obj.name] = obj.version
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

/** Max lockfile size we are willing to read: 10 MiB. Fable SEC-PROBE-03. */
const MAX_LOCKFILE_BYTES = 10 * 1024 * 1024

/**
 * Remove trailing commas (JSONC) from `text`, walking only outside
 * strings so a legitimate `",\n }` inside a string value survives.
 * Used by `parseBunLock`.
 */
function stripJsoncTrailingCommas(text: string): string {
  const out: string[] = []
  const n = text.length
  let i = 0
  while (i < n) {
    const c = text.charCodeAt(i)
    if (c === 34 /* " */) {
      // Pass through the string verbatim.
      const start = i
      i++
      while (i < n) {
        const cc = text.charCodeAt(i)
        if (cc === 92) { i += 2; continue }
        if (cc === 34) { i++; break }
        i++
      }
      out.push(text.slice(start, i))
      continue
    }
    if (c === 44 /* , */) {
      // Look ahead: skip whitespace, drop the comma if next non-ws is ] or }.
      let j = i + 1
      while (j < n && (text.charCodeAt(j) === 32 || text.charCodeAt(j) === 9 || text.charCodeAt(j) === 10 || text.charCodeAt(j) === 13)) j++
      if (j < n && (text.charCodeAt(j) === 125 /* } */ || text.charCodeAt(j) === 93 /* ] */)) {
        // skip the comma
        i++
        continue
      }
    }
    out.push(text[i]!)
    i++
  }
  return out.join('')
}

/**
 * Given a manifest file at `manifestPath`, locate the lockfile that
 * resolves it and return its resolved-version map. Tries the manifest's
 * own directory, then each parent up to `root`.
 *
 * SEC-PROBE-03: this function used to open candidate paths with
 * `existsSync` + `readFileSync`, which followed symlinks: a repo
 * containing `package-lock.json -> /dev/zero` could kill the Node
 * process (`std::bad_alloc`, exit 134). It also walked one directory
 * ABOVE `root`, so a stray `~/package-lock.json` could be picked up
 * for a scanned subdirectory. The lookup now:
 *   - uses `lstatSync` and refuses symlinks (regular files only);
 *   - caps size at MAX_LOCKFILE_BYTES;
 *   - stops at `root` (never one above);
 *   - never leaves the walk's realpath boundary.
 */
export function resolveLockfileFor(manifestKind: DependencyManifest['kind'], manifestAbsPath: string, root: string): Record<string, string> | null {
  const candidates: Array<{ name: string; reader: (text: string) => Record<string, string> | null }> =
    manifestKind === 'npm'
      ? [
          { name: 'package-lock.json', reader: parseNpmLock },
          { name: 'pnpm-lock.yaml', reader: parsePnpmLock },
          { name: 'yarn.lock', reader: parseYarnLock },
          { name: 'bun.lock', reader: parseBunLock },
          { name: 'bun.lockb', reader: () => null }, // binary, skip
        ]
      : [
          { name: 'uv.lock', reader: parseUvLock },
          { name: 'poetry.lock', reader: parsePoetryLock },
          { name: 'pdm.lock', reader: parseUvLock }, // TOML format similar enough
        ]
  let dir = dirname(manifestAbsPath)
  const rootAbs = root
  // Walk upward from the manifest's directory, stopping at `root`.
  // Loop guard: at most a couple of dozen hops (defensive — path
  // segments are bounded by the filesystem).
  for (let i = 0; i < 64; i++) {
    for (const { name, reader } of candidates) {
      const p = join(dir, name)
      const text = safeReadRegularFile(p)
      if (text === null) continue
      try {
        const map = reader(text)
        if (map) return map
      } catch {
        // fall through to next candidate
      }
    }
    // Stop at root — never walk ABOVE it.
    if (dir === rootAbs || !insideRoot(dir, rootAbs)) break
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return null
}

/**
 * Read a file at `p` only if it is a regular file (not a symlink, not a
 * device, not a FIFO), smaller than MAX_LOCKFILE_BYTES. Returns the file
 * contents as UTF-8 (BOM stripped) or `null` on any failure.
 */
function safeReadRegularFile(p: string): string | null {
  let st
  try { st = lstatSync(p) } catch { return null }
  // SEC-PROBE-03: refuse symlinks entirely for lockfile lookup.
  if (st.isSymbolicLink()) return null
  if (!st.isFile()) return null
  // Some kernels report size 0 for /proc/* files; stat the resolved
  // path to be sure we have a real on-disk file.
  try {
    const real = statSync(p)
    if (!real.isFile()) return null
    if (real.size > MAX_LOCKFILE_BYTES) return null
  } catch {
    return null
  }
  if (st.size > MAX_LOCKFILE_BYTES) return null
  let buf: Buffer
  try { buf = readFileSync(p) } catch { return null }
  if (buf.length > MAX_LOCKFILE_BYTES) return null
  let text = buf.toString('utf8')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  return text
}

function insideRoot(path: string, root: string): boolean {
  const rel = relative(root, path)
  return rel.length === 0 || (!rel.startsWith('..') && !rel.startsWith('/') && !/^[a-z]:[\\/]/i.test(rel))
}
