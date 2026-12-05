import { NextResponse } from 'next/server'
import { dbConfigured } from '@/lib/hosted/db'
import { dueEndpoints, runScan } from '@/lib/hosted/scan'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 300

function isAuthorised(req: Request): boolean {
  const expected = process.env.CRON_SECRET
  if (!expected) return false
  return (req.headers.get('authorization') || '') === `Bearer ${expected}`
}

const BATCH = 40
const CONCURRENCY = 4

/**
 * GET /api/cron/hosted-rescan — hourly.
 *
 * Scans every endpoint that is due under its plan (single: weekly, team:
 * daily). Running hourly spreads the load and catches up by itself after
 * an outage: whatever a run does not reach is still due next hour.
 */
export async function GET(req: Request): Promise<NextResponse> {
  if (!isAuthorised(req)) return NextResponse.json({ error: 'unauthorised' }, { status: 401 })
  if (!dbConfigured()) return NextResponse.json({ ok: true, skipped: 'no database' })

  const due = await dueEndpoints(BATCH)
  let scanned = 0
  let failed = 0
  let alerted = 0
  let next = 0
  async function worker(): Promise<void> {
    while (next < due.length) {
      const endpoint = due[next++]!
      try {
        const scan = await runScan(endpoint, 'schedule')
        scanned += 1
        if (!scan.ok) failed += 1
        if (scan.alerted) alerted += 1
      } catch (e) {
        failed += 1
        console.error('hosted rescan failed:', endpoint.id, (e as Error).message)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, due.length) }, worker))
  return NextResponse.json({ ok: true, due: due.length, scanned, failed, alerted })
}
