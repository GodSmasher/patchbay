import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import { encryptSecret, secretsConfigured } from '@/lib/hosted/crypto'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f-]{36}$/i

/**
 * PATCH /api/app/endpoints/:id { alertsEnabled?, authToken?, publicEnabled? }
 * authToken "" removes the token. publicEnabled turns the public status page
 * and badge on or off; the address gets its random slug the first time.
 */
export async function PATCH(request: Request, { params }: { params: { id: string } }): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!UUID_RE.test(params.id)) return NextResponse.json({ error: 'not found' }, { status: 404 })

  let body: { alertsEnabled?: boolean; authToken?: string; publicEnabled?: boolean }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }

  let tokenEnc: string | null | undefined
  if (typeof body.authToken === 'string') {
    const token = body.authToken.trim()
    if (token.length > 4096) return NextResponse.json({ error: 'token is too long' }, { status: 400 })
    if (token && !secretsConfigured()) return NextResponse.json({ error: 'private auth is not available yet' }, { status: 503 })
    tokenEnc = token ? encryptSecret(token) : null
  }

  const row = await one(
    `update endpoints set
       alerts_enabled = coalesce($3, alerts_enabled),
       auth_token_enc = case when $4 then $5 else auth_token_enc end,
       public_enabled = coalesce($6, public_enabled),
       public_slug = case when $6 is true then coalesce(public_slug, $7) else public_slug end
     where id = $1 and account_id = $2
     returning id`,
    [
      params.id,
      account.id,
      typeof body.alertsEnabled === 'boolean' ? body.alertsEnabled : null,
      tokenEnc !== undefined,
      tokenEnc ?? null,
      typeof body.publicEnabled === 'boolean' ? body.publicEnabled : null,
      randomBytes(9).toString('base64url'),
    ],
  )
  if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

/** DELETE /api/app/endpoints/:id — removes the endpoint and its scan history. */
export async function DELETE(request: Request, { params }: { params: { id: string } }): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  if (!UUID_RE.test(params.id)) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const row = await one('delete from endpoints where id = $1 and account_id = $2 returning id', [params.id, account.id])
  if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
