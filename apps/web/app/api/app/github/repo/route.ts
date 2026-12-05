import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { githubConfigured, installationRepos } from '@/lib/hosted/github'
import type { RepoRow } from '@/lib/hosted/repo-scan'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

async function myRepo(accountId: string): Promise<RepoRow | null> {
  return one<RepoRow>('select * from repos where account_id = $1 order by created_at limit 1', [accountId])
}

/** GET /api/app/github/repo — the repositories the installation lets us read, to pick one. */
export async function GET(): Promise<Response> {
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  const repo = await myRepo(account.id)
  if (!repo || !githubConfigured()) return NextResponse.json({ error: 'github is not connected' }, { status: 404 })
  try {
    const { repos, total } = await installationRepos(Number(repo.installation_id))
    return NextResponse.json({ total, repos: repos.map((r) => ({ id: r.id, fullName: r.full_name, private: r.private })) })
  } catch (e) {
    console.error('listing repos failed:', (e as Error).message)
    return NextResponse.json({ error: 'could not read your repositories from GitHub' }, { status: 502 })
  }
}

/** POST /api/app/github/repo { repoId } — pick which repository belongs to the endpoint. */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  const repo = await myRepo(account.id)
  if (!repo || !githubConfigured()) return NextResponse.json({ error: 'github is not connected' }, { status: 404 })

  let body: { repoId?: number }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  try {
    // The id must be one the installation really grants, not just any number.
    const { repos } = await installationRepos(Number(repo.installation_id))
    const picked = repos.find((r) => r.id === body.repoId)
    if (!picked) return NextResponse.json({ error: 'that repository is not available to the app' }, { status: 404 })
    await one(
      `update repos set github_repo_id = $2, full_name = $3, default_branch = $4, is_private = $5,
         pending_sha = null, pending_since = null, last_sha = null, last_scanned_at = null
       where id = $1 returning id`,
      [repo.id, picked.id, picked.full_name, picked.default_branch, picked.private],
    )
    // Scans of a previously picked repository do not belong to the new one.
    await one('delete from repo_scans where repo_id = $1 returning id', [repo.id])
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('choosing repo failed:', (e as Error).message)
    return NextResponse.json({ error: 'could not read your repositories from GitHub' }, { status: 502 })
  }
}

/**
 * DELETE /api/app/github/repo — disconnect. Removes the link and every repo
 * scan here. It does not uninstall the app on GitHub: that is the owner's to
 * do, and an installation can cover an organisation we should not touch.
 */
export async function DELETE(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  await one('delete from repos where account_id = $1 returning id', [account.id])
  return NextResponse.json({ ok: true })
}
