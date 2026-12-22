import type { Check, CheckOutput } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SECRET-001',
  category: 'Config',
  primarySource: 'Common credential-pattern regex library + NIST credential guidance',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

export const secret001: Check = {
  id: 'SECRET-001',
  severity: 'critical',
  title: 'Hardcoded secret in source',
  run: (snapshot): CheckOutput[] => {
    const d = snapshot.directory
    if (!d || d.secretHits.length === 0) return []
    return d.secretHits.map((hit) => hit.testData ? ({
      id: 'SECRET-001',
      severity: 'low' as const,
      confidence: 'medium' as const,
      title: `Secret-shaped value in benchmark data ${hit.path}:${hit.line}`,
      evidence: `Pattern "${hit.pattern}" matched: ${redact(hit.match)}. The file is a data file in a benchmark or corpus directory, where such values are usually synthetic test cases.`,
      fix: 'If the value is synthetic, no action is needed; a clearly fake value (for example one containing "EXAMPLE" or "TEST") stops this note. If it is a real credential, rotate it and remove it from the file and from git history.',
      docsUrl: 'https://patchbay-mcp.dev/audit/docs/secret-001',
    }) : ({
      id: 'SECRET-001',
      severity: 'critical' as const,
      confidence: 'high' as const,
      title: `Hardcoded secret in ${hit.path}:${hit.line}`,
      evidence: `Pattern "${hit.pattern}" matched: ${redact(hit.match)}`,
      fix: 'Move the secret into an environment variable or secret manager. Rotate the leaked value immediately; assume it is public.',
      docsUrl: 'https://patchbay-mcp.dev/audit/docs/secret-001',
    }))
  },
}

function redact(s: string): string {
  if (s.length <= 8) return '***'
  return `${s.slice(0, 4)}…${s.slice(-2)}`
}
