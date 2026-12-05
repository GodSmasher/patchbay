import { NextResponse } from 'next/server'
import { clearSession, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  await clearSession()
  return NextResponse.json({ ok: true })
}
