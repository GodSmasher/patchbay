import { NextResponse } from 'next/server'
import { one, query } from '@/lib/hosted/db'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function authorised(request: Request): boolean {
  const admin = process.env.PATCHBAY_ADMIN_TOKEN
  return Boolean(admin) && request.headers.get('authorization') === `Bearer ${admin}`
}

/**
 * GET /api/admin/reports            Authorization: Bearer $PATCHBAY_ADMIN_TOKEN
 * Every false-positive report, newest first, with a count per check — the
 * checks that get reported most are the ones to look at first.
 */
export async function GET(request: Request): Promise<Response> {
  if (!authorised(request)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  const reports = await query(
    `select r.id, r.finding_id, r.status, r.note, r.created_at, r.finding, e.url, a.email
       from finding_reports r
       join endpoints e on e.id = r.endpoint_id
       join accounts a on a.id = r.account_id
      order by r.created_at desc limit 500`,
  )
  const byCheck = await query(
    `select finding_id, count(*)::int as reports, count(*) filter (where status = 'open')::int as open
       from finding_reports group by finding_id order by reports desc`,
  )
  return NextResponse.json({ byCheck, reports })
}

/**
 * POST /api/admin/reports { id, status }   status: open | confirmed | rejected
 * Records what we decided. "confirmed" = the customer was right and the check
 * needs fixing; "rejected" = the finding stands.
 */
export async function POST(request: Request): Promise<Response> {
  if (!authorised(request)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  let body: { id?: string; status?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  if (!body.id || !/^[0-9a-f-]{36}$/i.test(body.id)) return NextResponse.json({ error: 'id is required' }, { status: 400 })
  if (!['open', 'confirmed', 'rejected'].includes(body.status ?? '')) return NextResponse.json({ error: 'status must be open, confirmed or rejected' }, { status: 400 })
  const row = await one('update finding_reports set status = $2 where id = $1 returning id, finding_id, status', [body.id, body.status])
  if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json({ ok: true, report: row })
}
