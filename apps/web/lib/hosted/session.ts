import { cookies } from 'next/headers'
import { SignJWT, jwtVerify } from 'jose'
import { one } from './db'
import { isPlan, type Plan } from './plans'

/**
 * Session for the hosted app: a signed JWT in an HTTP-only cookie holding
 * the account id. Plan and email are read from Postgres on every request,
 * so a cancelled subscription takes effect immediately.
 */

export const APP_COOKIE = 'patchbay_app'
const MAX_AGE = 60 * 60 * 24 * 30

export interface Account {
  id: string
  email: string
  plan: Plan
  founding: boolean
  /** Set once Polar knows this account as a customer. */
  billingCustomerId: string | null
  billingStatus: string | null
}

function secret(): Uint8Array {
  const raw = process.env.PATCHBAY_SESSION_SECRET
  if (!raw || raw.length < 32) throw new Error('PATCHBAY_SESSION_SECRET must be set (32+ chars)')
  return new TextEncoder().encode(raw)
}

export async function setSession(accountId: string): Promise<void> {
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(accountId)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret())
  const store = await cookies()
  store.set(APP_COOKIE, jwt, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: MAX_AGE,
  })
}

export async function clearSession(): Promise<void> {
  const store = await cookies()
  store.delete(APP_COOKIE)
}

interface AccountRow {
  id: string
  email: string
  plan: string
  founding: boolean
  polar_customer_id: string | null
  polar_status: string | null
}

export function toAccount(r: AccountRow): Account {
  return {
    id: r.id,
    email: r.email,
    plan: isPlan(r.plan) ? r.plan : 'free',
    founding: r.founding,
    billingCustomerId: r.polar_customer_id,
    billingStatus: r.polar_status,
  }
}

/** The signed-in account, or null. */
export async function currentAccount(): Promise<Account | null> {
  const store = await cookies()
  const raw = store.get(APP_COOKIE)?.value
  if (!raw) return null
  let sub: string | undefined
  try {
    sub = (await jwtVerify(raw, secret(), { algorithms: ['HS256'] })).payload.sub
  } catch {
    return null
  }
  if (!sub) return null
  const row = await one<AccountRow>(
    'select id, email, plan, founding, polar_customer_id, polar_status from accounts where id = $1',
    [sub],
  )
  return row ? toAccount(row) : null
}

/**
 * State-changing requests must come from our own pages. SameSite=Lax already
 * blocks cross-site POSTs with the cookie; this is the second lock.
 */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return false
  try {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
    return new URL(origin).host === host
  } catch {
    return false
  }
}

export function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? request.headers.get('x-real-ip') ?? 'unknown'
}
