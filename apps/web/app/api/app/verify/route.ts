import { NextResponse } from 'next/server'
import { redeemLogin } from '@/lib/hosted/auth'
import { sameOrigin, setSession } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /api/app/verify { token } → redeems the link and starts the session. */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  let body: { token?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const accountId = await redeemLogin(body.token ?? '')
  if (!accountId) {
    return NextResponse.json({ error: 'this link has expired or was already used — request a new one' }, { status: 400 })
  }
  await setSession(accountId)
  return NextResponse.json({ ok: true })
}
