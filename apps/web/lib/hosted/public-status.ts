import { one } from './db'
import { PLANS, type Plan } from './plans'

/**
 * What the public status page and badge may show about a monitored
 * endpoint. Deliberately little: the host, the grade and when we last
 * looked. Never findings, tools or anything from an authenticated scan
 * beyond the grade — the page is public and the owner opted in to exactly
 * this.
 */
export interface PublicStatus {
  host: string
  /** False when the owner has no active plan: we are not scanning any more. */
  monitored: boolean
  everyDays: number
  grade: string | null
  score: number | null
  scannedAt: Date | null
  since: Date
}

const SLUG_RE = /^[A-Za-z0-9_-]{8,32}$/

export async function publicStatus(slug: string): Promise<PublicStatus | null> {
  if (!SLUG_RE.test(slug) || !process.env.DATABASE_URL) return null
  const row = await one<{ url: string; plan: Plan; created_at: Date; grade: string | null; score: number | null; scanned_at: Date | null }>(
    `select e.url, a.plan, e.created_at, s.grade, s.score, s.scanned_at
       from endpoints e
       join accounts a on a.id = e.account_id
       left join lateral (
         select grade, score, scanned_at from scans where endpoint_id = e.id and ok order by scanned_at desc limit 1
       ) s on true
      where e.public_slug = $1 and e.public_enabled`,
    [slug],
  )
  if (!row) return null
  const limits = PLANS[row.plan]
  return {
    host: new URL(row.url).host,
    monitored: limits.maxEndpoints > 0,
    everyDays: limits.rescanEveryDays,
    grade: row.grade,
    score: row.score,
    scannedAt: row.scanned_at,
    since: row.created_at,
  }
}

/** A grade is only shown as current while scans are still running and recent. */
export function isCurrent(s: PublicStatus, nowMs: number = Date.now()): boolean {
  if (!s.monitored || !s.scannedAt || !s.grade) return false
  const maxAgeDays = Math.max(s.everyDays, 1) * 2 + 1
  return nowMs - s.scannedAt.getTime() < maxAgeDays * 86_400_000
}
