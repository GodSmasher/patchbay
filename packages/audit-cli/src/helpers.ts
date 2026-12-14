// Pure helpers extracted from cli.ts so the reviewer-flagged behaviours
// (space-separated value flag → usage error, unknown flag → usage error,
// colour auto-detect, plural, auth-header parsing) are unit-testable.

export const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--auth',
  '--auth-header',
  '--out',
  '--format',
  '--fail-on',
  '--only-tier',
  '--stdio',
  '--probe-audience',
  '--probe-missing-aud',
  '--color',
])

export const BOOL_FLAGS: ReadonlySet<string> = new Set([
  '--ci',
  '--publish',
  '--trust',
  '--no-cta',
  '--probe-dcr-loopback',
  '--probe-headless-oauth',
  '--probe-tool-calls',
  '--json',
  '--sarif',
  '--pr-draft',
  '--only-verified',
  '--help',
  '-h',
])

export type FlagShapeIssue =
  | { kind: 'missing-value'; flag: string }
  | { kind: 'unknown-flag'; flag: string }

export function checkFlagShape(args: ReadonlyArray<string>): FlagShapeIssue[] {
  const issues: FlagShapeIssue[] = []
  for (const a of args) {
    if (!a.startsWith('--')) continue
    if (a.includes('=')) continue
    if (BOOL_FLAGS.has(a)) continue
    if (VALUE_FLAGS.has(a)) {
      issues.push({ kind: 'missing-value', flag: a })
      continue
    }
    issues.push({ kind: 'unknown-flag', flag: a })
  }
  return issues
}

export function flagValue(args: ReadonlyArray<string>, flag: string): string | undefined {
  const prefix = `${flag}=`
  const match = args.find((a) => a.startsWith(prefix))
  return match?.slice(prefix.length)
}

export type ColorMode = 'auto' | 'always' | 'never'

export interface ColorEnv {
  noColor?: string | undefined
  isTTY?: boolean | undefined
}

export function resolveColor(mode: ColorMode, hasOutPath: boolean, env: ColorEnv): boolean {
  if (mode === 'always') return true
  if (mode === 'never') return false
  if (env.noColor) return false
  if (hasOutPath) return false
  return Boolean(env.isTTY)
}

export function pluralize(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

export interface ParsedAuthHeader {
  ok: true
  name: string
  value: string
}
export interface AuthHeaderError {
  ok: false
  message: string
}

export function parseAuthHeader(raw: string): ParsedAuthHeader | AuthHeaderError {
  const colon = raw.indexOf(':')
  if (colon <= 0 || colon === raw.length - 1) {
    return { ok: false, message: `--auth-header must be "Name: value" (got ${JSON.stringify(raw)}).` }
  }
  const name = raw.slice(0, colon).trim()
  const value = raw.slice(colon + 1).trim()
  if (!/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(name) || !value) {
    return { ok: false, message: '--auth-header name must be a valid HTTP header token and value must be non-empty.' }
  }
  return { ok: true, name, value }
}

export interface UnreachableReport {
  findings: ReadonlyArray<{ id: string; evidence: string }>
}
export function isUnreachableReport(report: UnreachableReport): boolean {
  return report.findings.some(
    (f) => f.id === 'PROBE-001' && /did not respond|cannot judge auth posture/i.test(f.evidence),
  )
}
