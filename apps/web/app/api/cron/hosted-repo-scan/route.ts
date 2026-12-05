import { NextResponse } from 'next/server'
import { dbConfigured } from '@/lib/hosted/db'
import { githubConfigured } from '@/lib/hosted/github'
import { dueRepos, runRepoScan } from '@/lib/hosted/repo-scan'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const BATCH = 12
const CONCURRENCY = 3

/**
 * GET /api/cron/hosted-repo-scan — every ten minutes.
 *
 * Scans connected repositories that have a push waiting, were just
 * connected, or are past their plan's interval. The webhook only marks a
 * repository; the scanning happens here, so a burst of pushes becomes one
 * scan of the newest commit.
 */
export async function GET(req: Request): Promise<NextResponse> {
  const expected = process.env.CRON_SECRET
  if (!expected || (req.headers.get('authorization') || '') !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  }
  if (!dbConfigured() || !githubConfigured()) return NextResponse.json({ ok: true, skipped: 'not configured' })

  const due = await dueRepos(BATCH)
  let scanned = 0
  let failed = 0
  let alerted = 0
  let next = 0
  async function worker(): Promise<void> {
    while (next < due.length) {
      const repo = due[next++]!
      try {
        const scan = await runRepoScan(repo, repo.reason)
        scanned += 1
        if (!scan?.ok) failed += 1
        if (scan?.alerted) alerted += 1
      } catch (e) {
        failed += 1
        console.error('repo scan failed:', repo.id, (e as Error).message)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.length) }, worker))
  return NextResponse.json({ ok: true, due: due.length, scanned, failed, alerted })
}
