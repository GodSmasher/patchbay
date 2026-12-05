import { NextResponse } from 'next/server'
import { billingConfigured, createCheckout, productFor, type Interval } from '@/lib/hosted/billing'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

/**
 * POST /api/app/billing/checkout { interval: 'month' | 'year' }
 * Returns the URL of a Polar checkout for the single plan. Payment details
 * are entered on Polar's page; the plan is granted from Polar's state
 * afterwards (webhook, or the return to /app, whichever comes first).
 */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!billingConfigured()) return NextResponse.json({ error: 'checkout opens on January 1' }, { status: 503 })
  if (account.plan !== 'free') return NextResponse.json({ error: 'you already have a plan — manage it under billing' }, { status: 409 })

  let body: { interval?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const interval: Interval = body.interval === 'year' ? 'year' : 'month'
  const product = productFor(interval, account.founding)
  if (!product) return NextResponse.json({ error: 'that plan is not available yet' }, { status: 503 })

  try {
    const url = await createCheckout(account, product, `${BASE}/app?checkout=success`)
    return NextResponse.json({ url })
  } catch (e) {
    console.error('checkout failed:', (e as Error).message)
    return NextResponse.json({ error: 'could not start checkout, try again' }, { status: 502 })
  }
}
