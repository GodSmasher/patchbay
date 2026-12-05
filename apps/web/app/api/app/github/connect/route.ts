import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { githubConfigured, installUrl } from '@/lib/hosted/github'
import { signInstallState } from '@/lib/hosted/github-state'
import { PLANS } from '@/lib/hosted/plans'
import { currentAccount } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

/**
 * GET /api/app/github/connect — sends the signed-in owner to GitHub to
 * install the app on a repository. A plain link, so it is a GET; it changes
 * nothing here. The signed state ties GitHub's redirect back to this account.
 */
export async function GET(): Promise<Response> {
  const account = await currentAccount()
  if (!account) return NextResponse.redirect(`${BASE}/app/login`)
  const back = (code: string) => NextResponse.redirect(`${BASE}/app/repository?github=${code}`)
  if (!githubConfigured()) return back('unavailable')
  if (PLANS[account.plan].maxEndpoints === 0) return back('no-plan')
  const endpoint = await one<{ id: string }>('select id from endpoints where account_id = $1 order by created_at limit 1', [account.id])
  if (!endpoint) return NextResponse.redirect(`${BASE}/app`)
  return NextResponse.redirect(installUrl(await signInstallState(account.id, endpoint.id)))
}
