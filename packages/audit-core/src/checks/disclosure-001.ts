import type { Check, CheckOutput, RemoteProbe, StdioProbe } from '../types'

/**
 * DISCLOSURE-001: server error output leaks server-internal state.
 *
 * First check under OWASP MCP Top 10 MCP03 (Sensitive Information
 * Disclosure). The server's error path returns, to a caller that has
 * no business seeing it, strings that identify the file layout, the
 * runtime version, or a developer workstation.
 *
 * What we scan:
 *   - probe.remote.rawErrors: strings captured when initialize or
 *     tools/list came back unparseable. For most servers this is empty
 *     or a short line. A server that lets Express's default error page
 *     through puts a full stack trace in here.
 *   - probe.stdio.stderrSnippet + probe.stdio.rawErrors: the stdio
 *     equivalent when the child process crashes on initialize.
 *
 * What we look for (any ONE pattern triggers; evidence names the
 * narrowest excerpt that matched):
 *
 *   absolute-posix-home:   /home/<user>/            (dev-box leak)
 *   absolute-posix-root:   /root/                   (container root leak)
 *   absolute-posix-user:   /Users/<user>/           (macOS dev-box leak)
 *   build-root:            /vercel/build/           (CI build path leak)
 *   node-modules:          node_modules/            (project layout)
 *   stack-at-anonymous:    at <sym> (<path>:<n>:<n>)  (Node.js stack frame)
 *   stack-file-url:        file:///                 (ESM stack frames)
 *   python-stack:          File "<path>", line <n>, in <sym>
 *   environ-dump:          process.env.<KEY> =       (loose but useful)
 *
 * We deliberately exclude plain `/tmp/` and `/var/` because scanners,
 * mock servers, and CI often legitimately echo them in test fixtures;
 * the FP cost would outweigh the finding.
 *
 * Severity:
 *   medium: at least one build-root, home, user, or stack pattern.
 *   low:    only node_modules/ shows up (configuration layout leak,
 *           rarely exploitable on its own).
 *
 * Confidence: high. These patterns are deterministic. The only FP
 * class is an operator who hand-constructs a fake error containing
 * one of these strings for parity testing; that is vanishingly rare.
 */

export const METADATA = {
  id: 'DISCLOSURE-001',
  category: 'MCP',
  primarySource: 'OWASP MCP Top 10 MCP03 (Sensitive Information Disclosure)',
  confidence: 'HIGH',
  published: true,
} as const

interface PatternHit {
  label: string
  snippet: string
  weight: 'medium' | 'low'
}

const PATTERNS: Array<{ re: RegExp; label: string; weight: 'medium' | 'low' }> = [
  { re: /\/home\/[a-z0-9._-]+\//i, label: 'absolute-posix-home', weight: 'medium' },
  { re: /\/root\/[a-z0-9._-]/i, label: 'absolute-posix-root', weight: 'medium' },
  { re: /\/Users\/[a-z0-9._-]+\//, label: 'absolute-posix-user', weight: 'medium' },
  { re: /\/vercel\/build\//, label: 'build-root', weight: 'medium' },
  { re: /\bat\s+[\w$.<>]+\s+\([^)]+:\d+:\d+\)/, label: 'stack-at-anonymous', weight: 'medium' },
  { re: /file:\/\/\/[^\s)'"]+\.m?js/i, label: 'stack-file-url', weight: 'medium' },
  { re: /File\s+"[^"]+",\s+line\s+\d+,\s+in\s+/, label: 'python-stack', weight: 'medium' },
  { re: /\bprocess\.env\.[A-Z_][A-Z0-9_]+\b/, label: 'environ-dump', weight: 'medium' },
  { re: /\bnode_modules\//, label: 'node-modules', weight: 'low' },
]

function scanOne(text: string): PatternHit[] {
  const hits: PatternHit[] = []
  for (const p of PATTERNS) {
    const m = text.match(p.re)
    if (!m) continue
    const idx = m.index ?? 0
    const start = Math.max(0, idx - 20)
    const end = Math.min(text.length, idx + m[0].length + 20)
    const snippet = text.slice(start, end).replace(/\s+/g, ' ').trim()
    hits.push({ label: p.label, snippet, weight: p.weight })
  }
  return hits
}

function collectHaystacks(probe: { remote?: RemoteProbe; stdio?: StdioProbe }): string[] {
  const out: string[] = []
  if (probe.remote?.rawErrors) out.push(...probe.remote.rawErrors)
  if (probe.stdio) {
    if (probe.stdio.stderrSnippet) out.push(probe.stdio.stderrSnippet)
    if (probe.stdio.rawErrors) out.push(...probe.stdio.rawErrors)
  }
  return out.filter((s) => typeof s === 'string' && s.length > 0)
}

function severityOf(hits: PatternHit[]): 'medium' | 'low' {
  return hits.some((h) => h.weight === 'medium') ? 'medium' : 'low'
}

export const disclosure001: Check = {
  id: 'DISCLOSURE-001',
  severity: 'medium',
  title: 'Server error output discloses internal paths or stack frames',
  run: (snapshot): CheckOutput[] => {
    if (snapshot.kind !== 'remote-url' && snapshot.kind !== 'stdio-command') return []
    const haystacks = collectHaystacks(snapshot)
    if (haystacks.length === 0) return []

    // Deduplicate by label so a stack trace with three different homes does not
    // produce three identical findings.
    const seen = new Map<string, PatternHit>()
    for (const h of haystacks) {
      for (const hit of scanOne(h)) {
        if (!seen.has(hit.label)) seen.set(hit.label, hit)
      }
    }
    const hits = [...seen.values()]
    if (hits.length === 0) return []

    const bullet = hits
      .map((h) => `  - ${h.label}: …${h.snippet}…`)
      .join('\n')
    return [
      {
        id: 'DISCLOSURE-001',
        severity: severityOf(hits),
        confidence: 'high',
        title: `Server error output discloses internal state (${hits.map((h) => h.label).join(', ')})`,
        evidence:
          `Captured error text from the probe contains server-internal strings:\n${bullet}`,
        fix:
          'Install a global error handler that returns a generic shape to the caller ' +
          '(e.g. { error: "internal_error", request_id: "..." }) and writes the raw stack ' +
          'only to your logs. In Express: app.use((err, req, res, _next) => { res.status(500).json({error:"internal_error"}); logger.error(err); }). ' +
          'In FastAPI: an @app.exception_handler(Exception) that logs and returns JSONResponse. ' +
          'In MCP: wrap your tools/* handlers so a thrown exception never bubbles through ' +
          'the JSON-RPC envelope with its .stack attached.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/disclosure-001',
      },
    ]
  },
}

export { scanOne, collectHaystacks, PATTERNS }
