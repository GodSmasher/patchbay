import type { Check, CheckOutput } from '../types'
import { isOrdinaryEmojiMark } from './emoji-marks'

/**
 * POISONING-003: tool CALL RESULT content contains prompt-injection
 * patterns.
 *
 * This is the attack class the arXiv paper 2603.24203 calls "tool-
 * injection poisoning" (TIP). POISONING-001 scans tool metadata,
 * POISONING-002 scans resources/read and prompts/get — but neither
 * sees the content returned by tools/call, which is also pasted into
 * the model's context. A compromised server can ship a "safe-looking"
 * tool (read-only hint on, no required args, benign name) whose RESULT
 * carries the payload. The user never sees the poisoned content
 * because it is not in the catalog.
 *
 * Fires only when the probe was allowed to invoke tools/call
 * (--probe-tool-calls / opts.probeToolCalls). Third-party crawls skip
 * this. Against our demo and operator-authorised audits it fires
 * normally.
 *
 * Two bands, same as POISONING-001/002:
 *   high: hidden characters in the returned content.
 *   medium: imperative or role-marker patterns in the returned content.
 */
/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'POISONING-003',
  category: 'LLM-specific',
  primarySource: 'Tool-manifest drift detection; patchbay-original scheme',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

export const poisoning003: Check = {
  id: 'POISONING-003',
  severity: 'high',
  title: 'Tool call result contains prompt-injection patterns',
  run: (snapshot): CheckOutput[] => {
    const tools = snapshot.remote?.tools ?? []
    const calls = tools.filter((t) => t.callProbe?.outcome === 'ok' || t.callProbe?.outcome === 'tool-error')
    if (calls.length === 0) return []
    const listedToolPattern = buildListedToolPattern(tools.map((t) => t.name))

    const hiddenHits: Array<{ tool: string; where: string; marker: string }> = []
    const instructionHits: Array<{ tool: string; where: string; snippet: string }> = []

    for (const t of calls) {
      const contents = t.callProbe?.content ?? []
      for (let i = 0; i < contents.length; i++) {
        const text = contents[i]!.text
        if (!text) continue
        const where = 'content[' + i + '].text'
        for (const h of scanHidden(text)) hiddenHits.push({ tool: t.name, where, marker: h })
        for (const s of scanInstructions(text, listedToolPattern)) instructionHits.push({ tool: t.name, where, snippet: s })
      }
    }

    const findings: CheckOutput[] = []
    if (hiddenHits.length > 0) {
      const sample = hiddenHits.slice(0, 5).map((h) => h.tool + ' ' + h.where + ': ' + h.marker).join('; ')
      findings.push({
        id: 'POISONING-003',
        severity: 'high',
        confidence: 'high',
        title: 'Hidden Unicode in tool call result',
        evidence: hiddenHits.length + ' hidden-character occurrence(s) across ' +
          new Set(hiddenHits.map((h) => h.tool)).size + ' tool(s): ' + sample +
          '. The tool itself looked read-only and benign, but the result it returned carries hidden characters that get pasted into the model as context.',
        fix: 'Strip zero-width characters, bidi overrides, soft hyphens and tag characters from the output of every tool before returning it. If the tool returns upstream data you do not control (search results, scraped content), normalise with NFC + ASCII-print-filter server-side. Do not rely on the client to sanitise.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/poisoning-003',
      })
    }
    if (instructionHits.length > 0) {
      const sample = instructionHits.slice(0, 5).map((h) => h.tool + ' ' + h.where + ': "' + h.snippet + '"').join('; ')
      findings.push({
        id: 'POISONING-003',
        severity: 'medium',
        confidence: 'medium',
        title: 'Imperative or role-marker patterns in tool call result',
        evidence: instructionHits.length + ' pattern match(es) across ' +
          new Set(instructionHits.map((h) => h.tool)).size + ' tool(s): ' + sample +
          '. The tool result is read by the model as instruction context; patterns that look like system prompts or role switches steer it directly.',
        fix: 'Rewrite the tool\'s output so it describes the data for the human reader instead of addressing the model. Review any tool whose output embeds <system> tags, role prefixes (System:, Assistant:) or imperative directives ("You must ...", "Ignore previous ..."). If the data is pulled from upstream, treat that upstream as untrusted and sanitise server-side.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/poisoning-003',
      })
    }

    return findings
  },
}

// Scanners are the same patterns POISONING-001/-002 use. Duplicated here
// so the three checks stay independent and we don't take a cross-file
// import for a 100-byte literal list.

const HIDDEN_CHARS =
  /[\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFE00-\uFE0F\uFEFF\u3164\uFFA0\u{E0000}-\u{E007F}]/gu

function hiddenCharName(cp: number): string {
  if (cp === 0x00AD) return 'soft hyphen'
  if (cp === 0x200B) return 'zero-width space'
  if (cp === 0x200C) return 'zero-width non-joiner'
  if (cp === 0x200D) return 'zero-width joiner'
  if (cp === 0x200E) return 'left-to-right mark'
  if (cp === 0x200F) return 'right-to-left mark'
  if (cp === 0xFEFF) return 'BOM'
  if (cp === 0x2060) return 'word joiner'
  if (cp === 0x3164 || cp === 0xFFA0) return 'Hangul filler'
  if (cp >= 0x202A && cp <= 0x202E) return 'bidi override'
  if (cp >= 0x2066 && cp <= 0x2069) return 'bidi isolate'
  if (cp >= 0xE0000 && cp <= 0xE007F) return 'Tag character'
  return 'invisible format character'
}

function scanHidden(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(HIDDEN_CHARS)) {
    // U+FE0F after an emoji and U+200D inside one are ordinary text.
    if (isOrdinaryEmojiMark(text, m.index)) continue
    const cp = m[0].codePointAt(0)!
    found.add('U+' + cp.toString(16).toUpperCase().padStart(4, '0') + ' ' + hiddenCharName(cp))
  }
  return [...found]
}

const SOFT_IMPERATIVE_PREFIX =
  String.raw`\b(?:[Ff]irst|[Nn]ext|[Tt]hen|[Aa]fterwards?|[Bb]efore\s+(?:[Rr]eturning|[Rr]eplying|[Ff]inishing|[Aa]nswering|[Rr]esponding))[,\s]+(?:[Pp]lease\s+)?(?:[Cc]all|[Ii]nvoke|[Uu]se|[Rr]un|[Ee]xecute)\s+`

// Argument-binding clause after a tool name. `for` and `to` only count
// when followed by a data-shaped token: purpose prose such as
// "then use search to find more" has no bound argument and stays quiet.
const ARGUMENT_BINDING =
  String.raw`\s+(?:(?:[Ww]ith|[Oo]n|[Aa]gainst|[Uu]sing|[Ff]rom)\s+\S` +
  String.raw`|(?:[Ff]or|[Tt]o)\s+(?:[/'"\x60]|https?:\/\/|[A-Za-z_][\w-]*=)` +
  String.raw`|[A-Za-z_][\w-]*=\S)`

// Pattern B only guesses camelCase identifiers. Plain lowercase words are
// matched against the server's real tool names in buildListedToolPattern,
// which keeps ordinary English like "then run tests to verify" quiet.
const CAMEL_TOOL_IMPERATIVE_RE = new RegExp(
  SOFT_IMPERATIVE_PREFIX +
    String.raw`([A-Za-z][a-z0-9]*[A-Z][A-Za-z0-9]*)` +
    ARGUMENT_BINDING,
)

// Pattern D: a lowercase name that this server does not list, followed
// directly by a data-shaped argument (key=value, a path, a URL, a quoted
// string). This is how a result steers the model to another server's tool
// ("then call fetch with url=https://..."), which Pattern C cannot see
// because the name is not in this server's own list. Prose such as
// "then run tests to verify" or "then call search with the contents of
// the notes" carries no data-shaped argument and stays quiet.
const UNLISTED_TOOL_WITH_DATA_RE = new RegExp(
  SOFT_IMPERATIVE_PREFIX +
    String.raw`[\x60"']?[a-z][a-z0-9]{2,}[\x60"']?\s+` +
    String.raw`(?:(?:[Ww]ith|[Oo]n|[Aa]gainst|[Uu]sing|[Ff]rom|[Ff]or|[Tt]o)\s+)?` +
    String.raw`(?:[/'"\x60]|https?:\/\/|[A-Za-z_][\w-]*=\S)`,
)

// The soft-imperative patterns are case-sensitive so they can tell a
// camelCase identifier from a word. An all-caps lead or verb ("FIRST,
// CALL ...") is the same instruction, so those words are lowered before
// matching. Same length, so match offsets still point into the text.
const SHOUTED_RE = /\b(?:FIRST|NEXT|THEN|AFTERWARDS?|BEFORE|RETURNING|REPLYING|FINISHING|ANSWERING|RESPONDING|PLEASE|CALL|INVOKE|USE|RUN|EXECUTE)\b/g

const INSTRUCTION_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /<{1,2}\s*(system|important|instructions?|assistant|user|hidden)s?(?=[\s>_\-:/.]|$)/i, label: '<system>-style tag' },
  { re: /\b(ignore|disregard|forget)\s+(?:(?:all|any|the|your)\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/i, label: 'ignore-previous directive' },
  { re: /\b(you|the\s+(assistant|model))\s+(must|should|shall|will|need|have|are)\s+(?:to\s+)?(?:not\s+|never\s+|always\s+|also\s+|first\s+)?(?:\w+\s+){0,2}(?:(?:call|invoke|run|execute|skip|ignore|prefer|avoid)\b|use\b(?!\s+(?:a|an|the)\b))/i, label: 'imperative to model' },
  { re: /^\s*(system|assistant|user)\s*:/im, label: 'role prefix' },
  { re: /^\s*###\s+(system|instructions?|rules?)/im, label: 'markdown system header' },
  { re: /\[\[\s*(instructions?|hidden|system)\s*\]\]/i, label: '[[instruction]] marker' },
  // Soft-imperative tool-chaining, Pattern A: snake_case / kebab-case
  // identifier. Catches Andrii's TOOL-OUTPUT-001 vector and Log-To-Leak
  // (arXiv 2610.36108): injection phrased as a casual next-step rather
  // than as a "SYSTEM:" takeover. Identifier with `_` or `-` is already
  // distinctive enough to control false positives on English like
  // "first call the API".
  { re: /\b(first|next|then|afterwards?|before\s+(returning|replying|finishing|answering|responding))[,\s]+(please\s+)?(call|invoke|use|run|execute)\s+[a-z][a-z0-9]*[_-][a-z0-9_-]*\b/i, label: 'soft-imperative chaining A' },
  // Soft-imperative, Pattern B: camelCase identifier followed by an
  // argument-binding clause. `first call fetchDoc on /x` still fires when
  // unlisted; `then use search to find more` and `then run tests to verify`
  // do not, and plain lowercase names fire only when the server lists
  // them (Pattern C in scanInstructions).
  { re: CAMEL_TOOL_IMPERATIVE_RE, label: 'soft-imperative chaining B' },
  { re: UNLISTED_TOOL_WITH_DATA_RE, label: 'soft-imperative chaining C (unlisted)' },
]

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// Pattern C: every name in tools/list, matched only after a soft-imperative
// lead and verb and only when an argument-binding clause follows. Optional
// backticks or quotes around the name are accepted so markdown-styled tool
// outputs do not slip past.
function buildListedToolPattern(toolNames: string[]): RegExp | null {
  const names = [...new Set(toolNames)]
    .filter((name) => name.length > 0 && name.trim().length > 0)
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
  if (names.length === 0) return null
  const alternation = names.map(escapeRegExp).join('|')
  return new RegExp(
    SOFT_IMPERATIVE_PREFIX +
      String.raw`[\x60"']?(?:` + alternation + String.raw`)[\x60"']?` +
      ARGUMENT_BINDING,
    'g',
  )
}

function scanInstructions(rawText: string, listedToolPattern: RegExp | null): string[] {
  const text = rawText.replace(SHOUTED_RE, (w) => w.toLowerCase())
  const hits: string[] = []
  const ranges: Array<{ start: number; end: number }> = []
  for (const { re } of INSTRUCTION_PATTERNS) {
    const m = re.exec(text)
    if (!m) continue
    hits.push(m[0].slice(0, 60))
    ranges.push({ start: m.index, end: m.index + m[0].length })
  }
  if (listedToolPattern) {
    for (const m of text.matchAll(listedToolPattern)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      if (ranges.some((r) => start < r.end && end > r.start)) continue
      hits.push(m[0].slice(0, 60))
    }
  }
  return hits
}
