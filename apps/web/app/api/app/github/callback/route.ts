import { NextResponse } from 'next/server'
import { one, query } from '@/lib/hosted/db'
import { githubConfigured, installationRepos, verifyInstallationOwner } from '@/lib/hosted/github'
import { readInstallState } from '@/lib/hosted/github-state'
import { currentAccount } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

/**
 * GET /api/app/github/callback?code=…&installation_id=…&state=…
 *
 * Where GitHub sends the browser after the app was installed (the app's
 * "Setup URL" and "Callback URL"). Nothing in this URL is trusted on its
 * own: the state must be ours and belong to the signed-in account, and the
 * GitHub user behind `code` must really have access to the installation.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url)
  const back = (code: string) => NextResponse.redirect(`${BASE}/app/repository?github=${code}`)

  const account = await currentAccount()
  if (!account) return NextResponse.redirect(`${BASE}/app/login`)
  if (!githubConfigured()) return back('unavailable')

  const state = await readInstallState(url.searchParams.get('state') ?? '')
  if (!state || state.accountId !== account.id) return back('expired')

  const installationId = Number(url.searchParams.get('installation_id'))
  const code = url.searchParams.get('code')
  if (!Number.isSafeInteger(installationId) || installationId <= 0) return back('cancelled')
  if (!code) return back('no-authorization')

  const endpoint = await one<{ id: string }>('select id from endpoints where id = $1 and account_id = $2', [state.endpointId, account.id])
  if (!endpoint) return back('expired')

  try {
    if (!(await verifyInstallationOwner(code, installationId))) return back('not-yours')
    const { repos } = await installationRepos(installationId)
    // Exactly one repository granted: no need to ask which one.
    const only = repos.length === 1 ? repos[0]! : null
    await query(
      `insert into repos (account_id, endpoint_id, installation_id, github_repo_id, full_name, default_branch, is_private)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (endpoint_id) do update set
         installation_id = excluded.installation_id, github_repo_id = excluded.github_repo_id, full_name = excluded.full_name,
         default_branch = excluded.default_branch, is_private = excluded.is_private,
         pending_sha = null, pending_since = null, last_sha = null, last_scanned_at = null`,
      [account.id, endpoint.id, installationId, only?.id ?? null, only?.full_name ?? null, only?.default_branch ?? null, only?.private ?? null],
    )
    return back(only ? 'connected' : repos.length === 0 ? 'no-repos' : 'choose')
  } catch (e) {
    console.error('github callback failed:', (e as Error).message)
    return back('failed')
  }
}
