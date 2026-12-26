import type { Severity, TargetSnapshot } from '../types'

/**
 * Patchbay score: 0-100, higher is better. Used for the public report
 * badge (A+ down to F). Pure functions, so the CLI output, the web badge
 * and the registry sweep agree on the number.
 *
 * Weights (deductions from 100):
 *   critical  -30
 *   high      -15
 *   medium     -5
 *   low        -1
 *   info        0  (info findings do not reduce the score; they are
 *                   contextual, not problems)
 *
 * Each check id is charged once, at its most severe finding
 * (`scoreFindings`). Before 0.17.0 every finding was charged, so one
 * poisoned tool description that matched a high and a medium pattern of
 * the same check cost 20 points, and a server with fourteen shadowed tool
 * names cost 70 for what is one problem. The report still lists and
 * counts every finding; only the score stops stacking them.
 *
 * Floors at 0.
 */
export const WEIGHTS: Record<Severity, number> = {
  critical: 30,
  high: 15,
  medium: 5,
  low: 1,
  info: 0,
}

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info']

/**
 * Score from the findings themselves: each check id counts once, at its
 * most severe finding. This is the score to show and store.
 */
export function scoreFindings(findings: ReadonlyArray<{ id: string; severity: Severity }>): number {
  const worst = new Map<string, Severity>()
  for (const f of findings) {
    const cur = worst.get(f.id)
    if (!cur || SEVERITY_ORDER.indexOf(f.severity) < SEVERITY_ORDER.indexOf(cur)) worst.set(f.id, f.severity)
  }
  let penalty = 0
  for (const sev of worst.values()) penalty += WEIGHTS[sev]
  return Math.max(0, 100 - penalty)
}

/**
 * Counts per severity after the once-per-check rule: every check id is
 * counted once, at its most severe finding. `score(scoredCounts(f))`
 * equals `scoreFindings(f)`. Stored next to the raw counts on leaderboard
 * rows, which keep no finding ids.
 */
export function scoredCounts(
  findings: ReadonlyArray<{ id: string; severity: Severity }>,
): Record<Severity, number> {
  const worst = new Map<string, Severity>()
  for (const f of findings) {
    const cur = worst.get(f.id)
    if (!cur || SEVERITY_ORDER.indexOf(f.severity) < SEVERITY_ORDER.indexOf(cur)) worst.set(f.id, f.severity)
  }
  const counts: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const sev of worst.values()) counts[sev] += 1
  return counts
}

/**
 * Score for a report. Uses the findings when the report carries them and
 * falls back to the summary counts for stored rows that only kept counts.
 */
export function scoreReport(report: {
  summary: Record<Severity, number>
  findings?: ReadonlyArray<{ id: string; severity: Severity }>
}): number {
  return Array.isArray(report.findings) ? scoreFindings(report.findings) : score(report.summary)
}

/**
 * Score from summary counts alone. Charges every finding, because counts
 * do not say which check a finding belongs to. Only for rows stored
 * without their findings; everything else uses `scoreFindings`.
 */
export function score(summary: Record<Severity, number>): number {
  const penalty =
    summary.critical * WEIGHTS.critical +
    summary.high * WEIGHTS.high +
    summary.medium * WEIGHTS.medium +
    summary.low * WEIGHTS.low
  return Math.max(0, 100 - penalty)
}

export type LetterGrade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F'

/**
 * A grade that may also be 'unknown' when the target could not be
 * reached. Non-reachable servers produce zero findings, which would
 * otherwise collapse to score=100 → 'A+', silently flattering targets
 * that were never evaluated. Use `overallGrade(snapshot, summary)` to
 * derive this safely.
 */
export type OverallGrade = LetterGrade | 'unknown'

export function letterGrade(numericScore: number): LetterGrade {
  if (numericScore >= 95) return 'A+'
  if (numericScore >= 85) return 'A'
  if (numericScore >= 75) return 'B'
  if (numericScore >= 60) return 'C'
  if (numericScore >= 40) return 'D'
  return 'F'
}

/**
 * True when the snapshot represents a target that we never got
 * meaningful evidence from, so a letter grade would be misleading:
 *   - remote-url target whose probe reported reachable: false
 *   - stdio target that failed to spawn or whose initialize never
 *     round-tripped (toolsListOk === false AND initializeOk === false)
 * A directory probe always produces evidence (the source tree itself),
 * so it is never considered unknown.
 */
export function isUnknownReachability(snapshot: TargetSnapshot): boolean {
  if (snapshot.kind === 'remote-url' || snapshot.kind === 'patchbay-connector') {
    return !snapshot.remote || snapshot.remote.reachable === false
  }
  if (snapshot.kind === 'stdio-command' || snapshot.kind === 'local-command') {
    if (!snapshot.stdio) return true
    return !snapshot.stdio.initializeOk && !snapshot.stdio.toolsListOk
  }
  return false
}

/**
 * Grade for a report that respects reachability. Returns 'unknown' when
 * the snapshot shows the target was never evaluated (see
 * `isUnknownReachability`), otherwise the normal letter grade.
 *
 * Use this everywhere a grade is displayed or stored. The leaderboard
 * snapshot schema still carries an 'F' for legacy unreachable rows; new
 * ingest paths should write 'unknown' into their own representation
 * and translate when the LeaderboardGrade union is widened.
 */
export function overallGrade(
  snapshot: TargetSnapshot,
  summary: Record<Severity, number>,
  findings?: ReadonlyArray<{ id: string; severity: Severity }>,
): OverallGrade {
  if (isUnknownReachability(snapshot)) return 'unknown'
  return letterGrade(findings ? scoreFindings(findings) : score(summary))
}

/**
 * Colour for the badge, per grade. Kept simple so the SVG endpoint can
 * inline it without a theme lookup.
 */
export function gradeColor(grade: OverallGrade): string {
  return {
    'A+': '#16a34a', // green-600
    A: '#22c55e',    // green-500
    B: '#84cc16',    // lime-500
    C: '#eab308',    // yellow-500
    D: '#f97316',    // orange-500
    F: '#dc2626',    // red-600
    unknown: '#737373', // neutral-500
  }[grade]
}
