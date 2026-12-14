import type { Check, CheckOutput } from '../types'
import { isHeavyWrite } from './tool-shapes'

/**
 * SHADOW-001: one server's tool list contains multiple tools whose names
 * normalise to the same key. An MCP client that routes by name cannot
 * reliably pick one of them, and the model will choose "the tool whose
 * description fits best" — which can flip the destructive branch of
 * a pair. OWASP MCP Top 10 MCP09 (Tool-name shadowing / confusion).
 *
 * Normalisation strips the kind of separators MCP server authors
 * accidentally mix (snake_case vs camelCase vs kebab-case vs TitleCase):
 *
 *   read_file  →  readfile
 *   readFile   →  readfile
 *   read-file  →  readfile
 *   ReadFile   →  readfile
 *   READ.FILE  →  readfile
 *
 * This is a HIGH-confidence finding. Two distinct raw names collapsing
 * to one normalised key is a bug the operator can fix without judgment
 * calls. Severity depends on what is being shadowed:
 *
 *   high:   at least one of the colliding tools is heavy-write
 *           (delete/transfer/send/post/publish/…). The model picking the
 *           wrong branch has blast radius.
 *   medium: the collision involves only read-shaped or neutral tools.
 *
 * This check is deliberately FP-resistant: it only fires on collisions
 * inside a SINGLE server's own tools/list. It does NOT compare one
 * server's names against another server's names or against any brand
 * list — that cross-server work is the retired /leaderboard/impersonation
 * analysis and lives outside the per-scan audit.
 */
export const METADATA = {
  id: 'SHADOW-001',
  category: 'MCP',
  primarySource: 'OWASP MCP Top 10 MCP09 (Tool-name shadowing / confusion); patchbay-original in-list duplicate detector',
  confidence: 'HIGH',
  published: true,
} as const

function normaliseName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

export const shadow001: Check = {
  id: 'SHADOW-001',
  severity: 'medium',
  title: 'Multiple tools share a normalised name (routing ambiguity)',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.reachable) return []
    if (!r.tools || r.tools.length < 2) return []

    const groups = new Map<string, string[]>()
    for (const t of r.tools) {
      if (!t || typeof t.name !== 'string' || t.name.length === 0) continue
      const key = normaliseName(t.name)
      if (key.length === 0) continue
      const list = groups.get(key) ?? []
      list.push(t.name)
      groups.set(key, list)
    }

    const findings: CheckOutput[] = []
    for (const [key, names] of groups) {
      const distinct = Array.from(new Set(names))
      if (distinct.length < 2) continue
      const anyHeavy = distinct.some((n) => isHeavyWrite(n))
      const severity = anyHeavy ? 'high' : 'medium'
      const quoted = distinct.map((n) => `\`${n}\``).join(', ')
      findings.push({
        id: 'SHADOW-001',
        severity,
        confidence: 'high',
        title: 'Multiple tools share a normalised name (routing ambiguity)',
        evidence: `The server advertises ${distinct.length} tools whose names normalise to the same key \`${key}\`: ${quoted}. An MCP client that routes by name cannot pick one reliably; the model then selects "the tool whose description fits best", which can flip the destructive branch of a pair. ${anyHeavy ? 'At least one of the colliding names is heavy-write (delete/transfer/send/post/publish/…), so the wrong pick can cause data loss or money movement.' : 'The colliding names are read-shaped or neutral, so the blast radius is bounded.'}`,
        fix: 'Rename the colliding tools so each has a unique canonical form. If the duplicates are aliases on purpose (back-compat for an older client), remove the older ones once clients have migrated. Pick one casing convention (MCP community default is snake_case) and apply it across the whole tool list.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/shadow-001',
      })
    }

    return findings
  },
}
