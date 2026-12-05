import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { encryptSecret, secretsConfigured } from '@/lib/hosted/crypto'
import { PLANS } from '@/lib/hosted/plans'
import { runScan, type EndpointRow } from '@/lib/hosted/scan'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'
import { checkTarget } from '@/lib/hosted/target'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * POST /api/app/endpoints { url, authToken? }
 * Adds an endpoint to monitor (within the plan's limit) and runs the first scan.
 */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })

  let body: { url?: string; authToken?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }

  const limit = PLANS[account.plan].maxEndpoints
  const used = await one<{ n: string }>('select count(*) as n from endpoints where account_id = $1', [account.id])
  if (Number(used?.n ?? 0) >= limit) {
    return NextResponse.json(
      { error: limit === 0 ? 'choose a plan before adding an endpoint' : `your plan covers ${limit} endpoint${limit === 1 ? '' : 's'}` },
      { status: 402 },
    )
  }

  const target = await checkTarget(body.url ?? '')
  if (!target.ok) return NextResponse.json({ error: target.error }, { status: 400 })

  const token = (body.authToken ?? '').trim()
  if (token.length > 4096) return NextResponse.json({ error: 'token is too long' }, { status: 400 })
  if (token && !secretsConfigured()) {
    return NextResponse.json({ error: 'private auth is not available yet — add the endpoint without a token' }, { status: 503 })
  }

  const endpoint = await one<EndpointRow>(
    `insert into endpoints (account_id, url, auth_token_enc) values ($1, $2, $3)
     on conflict (account_id, url) do nothing
     returning *`,
    [account.id, target.url, token ? encryptSecret(token) : null],
  )
  if (!endpoint) return NextResponse.json({ error: 'you are already watching that endpoint' }, { status: 409 })

  const scan = await runScan(endpoint, 'first')
  return NextResponse.json({ ok: true, id: endpoint.id, scanned: scan.ok, error: scan.error })
}
