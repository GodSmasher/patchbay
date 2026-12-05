import { NextResponse } from 'next/server'
import { dbConfigured } from '@/lib/hosted/db'
import { requestLogin } from '@/lib/hosted/auth'
import { clientIp, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /api/app/login { email } → emails a one-time sign-in link. */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  if (!dbConfigured()) return NextResponse.json({ error: 'hosted plans are not live yet' }, { status: 503 })
  let body: { email?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const res = await requestLogin(body.email ?? '', clientIp(request))
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status })
  // Same answer whether or not an account exists for this address.
  return NextResponse.json({ ok: true })
}
