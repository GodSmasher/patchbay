import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { PLANS } from '@/lib/hosted/plans'
import { runScan, type EndpointRow } from '@/lib/hosted/scan'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID_RE = /^[0-9a-f-]{36}$/i
const MANUAL_EVERY_MINUTES = 60

/** POST /api/app/endpoints/:id/scan — rescan now, at most once an hour. */
export async function POST(request: Request, { params }: { params: { id: string } }): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (PLANS[account.plan].maxEndpoints === 0) return NextResponse.json({ error: 'your plan is not active' }, { status: 402 })
  if (!UUID_RE.test(params.id)) return NextResponse.json({ error: 'not found' }, { status: 404 })

  // Claim the slot atomically so two clicks cannot start two scans.
  const endpoint = await one<EndpointRow>(
    `update endpoints set last_manual_at = now()
     where id = $1 and account_id = $2
       and (last_manual_at is null or last_manual_at < now() - ($3 || ' minutes')::interval)
     returning *`,
    [params.id, account.id, String(MANUAL_EVERY_MINUTES)],
  )
  if (!endpoint) {
    const exists = await one('select 1 from endpoints where id = $1 and account_id = $2', [params.id, account.id])
    if (!exists) return NextResponse.json({ error: 'not found' }, { status: 404 })
    return NextResponse.json({ error: 'you can rescan by hand once an hour' }, { status: 429 })
  }
  const scan = await runScan(endpoint, 'manual')
  return NextResponse.json({ ok: true, scanned: scan.ok, error: scan.error })
}
