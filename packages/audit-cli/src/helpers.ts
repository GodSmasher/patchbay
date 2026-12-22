// Pure helpers extracted from cli.ts so the reviewer-flagged behaviours
// (space-separated value flag → usage error, unknown flag → usage error,
// colour auto-detect, plural, auth-header parsing, reachability) are
// unit-testable.

import type { AuditReport } from '@patchbay-nebius/audit-core'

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
  // oauth subcommand
  '--client-id',
  '--scope',
  '--timeout',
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
  // oauth subcommand
  '--no-open',
  '--verbose',
])

export type FlagShapeIssue =
  | { kind: 'missing-value'; flag: string }
  | { kind: 'unknown-flag'; flag: string }
  | { kind: 'unknown-short-flag'; flag: string }

export function checkFlagShape(args: ReadonlyArray<string>): FlagShapeIssue[] {
  const issues: FlagShapeIssue[] = []
  for (const a of args) {
    // Short flags: only -h is a known short form; anything else (-x, --v
    // without the dash) is rejected so it cannot drift into the target slot.
    // `--` alone is a positional separator and ignored.
    if (a === '--') continue
    if (!a.startsWith('--')) {
      if (a.startsWith('-') && a.length > 1) {
        if (BOOL_FLAGS.has(a)) continue
        issues.push({ kind: 'unknown-short-flag', flag: a })
      }
      continue
    }
    // `--name=value` form: validate the NAME is in VALUE_FLAGS so a typo
    // like `--fial-on=low` fails loud instead of being silently dropped.
    const eq = a.indexOf('=')
    if (eq > 0) {
      const name = a.slice(0, eq)
      if (VALUE_FLAGS.has(name)) {
        // `--auth=` (often an unset shell variable: --auth=$TOKEN) would run
        // the audit without the credential and look like a clean result.
        if (eq === a.length - 1) issues.push({ kind: 'missing-value', flag: name })
        continue
      }
      // Some flags take = (like --format=json) but a few bool flags should
      // not be set with =value either. Reject unknown names. BOOL_FLAGS
      // written as `--ci=yes` fall into unknown-flag too, which is the
      // right call: --ci does not take a value.
      issues.push({ kind: 'unknown-flag', flag: name })
      continue
    }
    // Bare `--name`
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

/**
 * Was the target actually probed? Anchors on snapshot state, not on the
 * wording of PROBE-001 evidence. If PROBE-001 is reworded, exit 3 keeps
 * working.
 *
 *   remote URL: snapshot.remote.reachable must be true.
 *   stdio:      the child must have spawned AND MCP initialize must have
 *               round-tripped. A command that started but never spoke
 *               MCP counts as unreachable for CI purposes — "0 findings"
 *               on a non-MCP process is misleading.
 *   directory:  N/A, always reachable if we got this far.
 */
export function isTargetUnreachable(report: AuditReport): boolean {
  const s = report.snapshot
  if (s.remote) return s.remote.reachable !== true
  if (s.stdio) return !(s.stdio.spawned && s.stdio.initializeOk)
  return false
}
