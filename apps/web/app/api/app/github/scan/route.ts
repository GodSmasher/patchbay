import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { githubConfigured } from '@/lib/hosted/github'
import { PLANS } from '@/lib/hosted/plans'
import { runRepoScan, type RepoRow } from '@/lib/hosted/repo-scan'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

/** POST /api/app/github/scan — scan the repository now. Once an hour by hand. */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!githubConfigured()) return NextResponse.json({ error: 'github is not available yet' }, { status: 503 })
  if (PLANS[account.plan].maxEndpoints === 0) return NextResponse.json({ error: 'scans are paused without an active plan' }, { status: 402 })

  const repo = await one<RepoRow>('select * from repos where account_id = $1 order by created_at limit 1', [account.id])
  if (!repo?.github_repo_id) return NextResponse.json({ error: 'no repository is connected' }, { status: 404 })
  // The first scan after connecting is free of the limit.
  if (repo.last_scanned_at && repo.last_manual_at && Date.now() - repo.last_manual_at.getTime() < 3_600_000) {
    return NextResponse.json({ error: 'you can scan by hand once an hour' }, { status: 429 })
  }
  const scan = await runRepoScan(repo, repo.last_scanned_at ? 'manual' : 'connect')
  if (!scan?.ok) return NextResponse.json({ error: scan?.error ?? 'the scan failed' }, { status: 502 })
  return NextResponse.json({ ok: true, findings: scan.findings?.length ?? 0 })
}
