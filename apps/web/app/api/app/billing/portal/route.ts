import { NextResponse } from 'next/server'
import { portalUrl } from '@/lib/hosted/billing'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

/** POST /api/app/billing/portal → Polar's customer portal (invoices, payment method, cancel). */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!account.billingCustomerId || !process.env.POLAR_ACCESS_TOKEN) {
    return NextResponse.json({ error: 'no billing account yet' }, { status: 404 })
  }
  try {
    return NextResponse.json({ url: await portalUrl(account.id, `${BASE}/app/settings`) })
  } catch (e) {
    console.error('portal failed:', (e as Error).message)
    return NextResponse.json({ error: 'could not open billing, try again' }, { status: 502 })
  }
}
