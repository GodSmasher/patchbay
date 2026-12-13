import type { Severity, TargetSnapshot } from '../types'

/**
 * Patchbay score: 0-100, higher is better. Used for the public report
 * badge (A+ down to F). Pure function over the summary counts so both
 * the CLI output and the web badge agree on the number.
 *
 * Weights (per-finding deductions from 100):
 *   critical  -30
 *   high      -15
 *   medium     -5
 *   low        -1
 *   info        0  (info findings do not reduce the score; they are
 *                   contextual, not problems)
 *
 * Floors at 0. One critical finding ~ A score of 70, two ~ 40, three ~ 10.
 * One medium or a handful of lows barely dent the grade.
 */
export const WEIGHTS: Record<Severity, number> = {
  critical: 30,
  high: 15,
  medium: 5,
  low: 1,
  info: 0,
}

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
export function overallGrade(snapshot: TargetSnapshot, summary: Record<Severity, number>): OverallGrade {
  if (isUnknownReachability(snapshot)) return 'unknown'
  return letterGrade(score(summary))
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
