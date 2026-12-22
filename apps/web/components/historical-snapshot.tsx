import Link from 'next/link'
import gradeStats from '../public/dashboard/grade-stats.json'

const n = (x: number) => x.toLocaleString('en-US')

/**
 * Shown at the top of blog posts that reference earlier registry cohorts
 * (25, 277, etc). Keeps the historical post readable while sending
 * readers to the current leaderboard for up-to-date numbers. Current
 * cohort numbers are pulled from public/dashboard/grade-stats.json so
 * this snapshot never drifts from the latest sweep.
 */
export function HistoricalSnapshot({ cohort }: { cohort: string }) {
  const capturedDate = gradeStats.capturedAt.slice(0, 10)
  return (
    <div className="my-6 rounded border border-paper-line bg-paper px-4 py-3 text-sm text-ink-soft">
      <strong className="text-ink">Historical snapshot.</strong> This post is based on the{' '}
      {cohort} registry sweep. Current numbers ({n(gradeStats.reachable)} reachable of{' '}
      {n(gradeStats.cohortSize)} public MCP servers graded as of {capturedDate}) live on the{' '}
      <Link
        href="/leaderboard"
        className="underline underline-offset-4 hover:text-ink"
      >
        leaderboard
      </Link>
      , rescanned weekly.
    </div>
  )
}
