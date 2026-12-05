import { randomBytes } from 'node:crypto'
import { one } from './db'
import { sha256 } from './crypto'
import { sendLoginMail } from './mail'
import { getClaim } from '@/lib/founding-store'

/**
 * Passwordless sign-in. We email a one-time link; opening it shows a
 * confirm button (so mail scanners that prefetch links cannot burn the
 * token), and confirming creates the session.
 */

const TOKEN_TTL_MINUTES = 20
const MAX_PER_EMAIL = 5 // per 15 minutes
const MAX_PER_IP = 20 // per hour

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function validEmail(email: string): boolean {
  return EMAIL_RE.test(email) && email.length <= 254
}

export type LoginRequest = { ok: true } | { ok: false; status: number; error: string }

export async function requestLogin(rawEmail: string, ip: string): Promise<LoginRequest> {
  const email = normEmail(rawEmail)
  if (!validEmail(email)) return { ok: false, status: 400, error: 'that email looks invalid' }

  const counts = await one<{ by_email: string; by_ip: string }>(
    `select
       (select count(*) from login_tokens where email = $1 and created_at > now() - interval '15 minutes') as by_email,
       (select count(*) from login_tokens where ip = $2 and created_at > now() - interval '1 hour') as by_ip`,
    [email, ip],
  )
  if (counts && (Number(counts.by_email) >= MAX_PER_EMAIL || Number(counts.by_ip) >= MAX_PER_IP)) {
    return { ok: false, status: 429, error: 'too many sign-in links requested, try again in a few minutes' }
  }

  const token = randomBytes(32).toString('base64url')
  await one(
    `insert into login_tokens (token_hash, email, ip, expires_at)
     values ($1, $2, $3, now() + ($4 || ' minutes')::interval)`,
    [sha256(token), email, ip, String(TOKEN_TTL_MINUTES)],
  )
  const sent = await sendLoginMail({ email, token, ttlMinutes: TOKEN_TTL_MINUTES })
  if (!sent.ok) {
    console.error('login mail failed:', sent.error)
    return { ok: false, status: 502, error: 'could not send the sign-in email, try again' }
  }
  return { ok: true }
}

/** Redeems a token once. Returns the account id, creating the account on first sign-in. */
export async function redeemLogin(token: string): Promise<string | null> {
  if (!token || token.length > 200) return null
  const row = await one<{ email: string }>(
    `update login_tokens set used_at = now()
     where token_hash = $1 and used_at is null and expires_at > now()
     returning email`,
    [sha256(token)],
  )
  if (!row) return null

  // People who claimed a founding spot keep that price when they subscribe.
  let founding = false
  try {
    founding = Boolean((await getClaim(row.email))?.founding)
  } catch (e) {
    console.error('founding lookup failed:', (e as Error).message)
  }
  const account = await one<{ id: string }>(
    `insert into accounts (email, founding) values ($1, $2)
     on conflict (email) do update set founding = accounts.founding or excluded.founding
     returning id`,
    [row.email, founding],
  )
  return account?.id ?? null
}
