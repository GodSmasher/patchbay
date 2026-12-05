import { NextResponse } from 'next/server'
import { firstDelivery, forgetDelivery, syncAccount } from '@/lib/hosted/billing'
import { verifyWebhook } from '@/lib/hosted/webhook-signature'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/polar/webhook
 *
 * Polar tells us that something about a customer changed. Anything whose
 * signature does not verify is rejected. We take only the customer's
 * external id (our account id) from the payload and then ask Polar for the
 * customer's current state, so duplicates and out-of-order deliveries are
 * harmless.
 *
 * Subscribe the endpoint to: customer.state_changed, subscription.created,
 * subscription.active, subscription.updated, subscription.canceled,
 * subscription.uncanceled, subscription.revoked, subscription.past_due.
 */

interface PolarEvent {
  type?: string
  data?: { external_id?: string | null; customer?: { external_id?: string | null } | null }
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.POLAR_WEBHOOK_SECRET
  if (!secret || !process.env.POLAR_ACCESS_TOKEN) return NextResponse.json({ error: 'billing not configured' }, { status: 503 })

  const body = await request.text()
  const id = request.headers.get('webhook-id')
  const ok = verifyWebhook(
    body,
    { id, timestamp: request.headers.get('webhook-timestamp'), signature: request.headers.get('webhook-signature') },
    secret,
  )
  if (!ok || !id) return NextResponse.json({ error: 'bad signature' }, { status: 403 })

  let event: PolarEvent
  try {
    event = JSON.parse(body) as PolarEvent
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const type = event.type ?? 'unknown'
  const relevant = type === 'customer.state_changed' || type.startsWith('subscription.')
  // 202 for events we do not act on, so Polar does not retry them.
  if (!relevant) return NextResponse.json({ ok: true, ignored: type }, { status: 202 })

  // subscription.* carries the customer; customer.state_changed is the customer.
  const accountId = type === 'customer.state_changed' ? event.data?.external_id : event.data?.customer?.external_id
  if (!accountId) return NextResponse.json({ ok: true, ignored: 'no external id' }, { status: 202 })

  if (!(await firstDelivery(id, type))) return NextResponse.json({ ok: true, duplicate: true })

  try {
    return NextResponse.json({ ok: true, ...(await syncAccount(accountId)) })
  } catch (e) {
    // Let Polar retry: forget the id so the retry is not treated as a duplicate.
    console.error('polar webhook failed:', type, (e as Error).message)
    await forgetDelivery(id)
    return NextResponse.json({ error: 'handler failed' }, { status: 500 })
  }
}
