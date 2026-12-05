import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { normEmail, validEmail } from '@/lib/hosted/auth'
import { isPlan } from '@/lib/hosted/plans'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/admin/plan { email, plan }   Authorization: Bearer $PATCHBAY_ADMIN_TOKEN
 *
 * Sets an account's plan by hand — for design partners and comped accounts.
 * Creates the account if the person has not signed in yet. A later Polar
 * subscription event for the same account overrides this.
 */
export async function POST(request: Request): Promise<Response> {
  const admin = process.env.PATCHBAY_ADMIN_TOKEN
  if (!admin || request.headers.get('authorization') !== `Bearer ${admin}`) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  }
  let body: { email?: string; plan?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const email = normEmail(body.email ?? '')
  if (!validEmail(email)) return NextResponse.json({ error: 'email looks invalid' }, { status: 400 })
  if (!isPlan(body.plan)) return NextResponse.json({ error: 'plan must be free, single, team or enterprise' }, { status: 400 })
  const row = await one<{ id: string; plan: string }>(
    `insert into accounts (email, plan) values ($1, $2)
     on conflict (email) do update set plan = excluded.plan
     returning id, plan`,
    [email, body.plan],
  )
  return NextResponse.json({ ok: true, account: row })
}
