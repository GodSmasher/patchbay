import { NextResponse } from 'next/server'
import { one } from '@/lib/hosted/db'
import type { SlimFinding } from '@/lib/hosted/diff'
import { sendFalsePositiveMail } from '@/lib/hosted/mail'
import { currentAccount, sameOrigin } from '@/lib/hosted/session'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/app/findings/report { findingId, note? }
 *
 * The owner says a finding from their latest scan is wrong. We keep the
 * report (one per endpoint and finding; reporting again updates the note)
 * and mail it to the team. The finding stays in the scan and in the score
 * until a human has looked at it.
 */
export async function POST(request: Request): Promise<Response> {
  if (!sameOrigin(request)) return NextResponse.json({ error: 'bad origin' }, { status: 403 })
  const account = await currentAccount()
  if (!account) return NextResponse.json({ error: 'sign in first' }, { status: 401 })

  let body: { findingId?: string; note?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const findingId = typeof body.findingId === 'string' ? body.findingId.trim() : ''
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 2000) : ''
  if (!/^[A-Z0-9-]{3,40}$/.test(findingId)) return NextResponse.json({ error: 'unknown finding' }, { status: 400 })

  // The finding must be in the latest successful scan of this account's endpoint.
  const scan = await one<{ id: string; endpoint_id: string; url: string; findings: SlimFinding[] | null }>(
    `select s.id, s.endpoint_id, e.url, s.findings
       from endpoints e
       join lateral (select id, endpoint_id, findings from scans where endpoint_id = e.id and ok order by scanned_at desc limit 1) s on true
      where e.account_id = $1
      order by e.created_at limit 1`,
    [account.id],
  )
  const finding = scan?.findings?.find((f) => f.id === findingId)
  if (!scan || !finding) return NextResponse.json({ error: 'that finding is not in your latest scan' }, { status: 404 })

  const saved = await one<{ fresh: boolean }>(
    `insert into finding_reports (account_id, endpoint_id, scan_id, finding_id, finding, note)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (endpoint_id, finding_id) do update set note = excluded.note, scan_id = excluded.scan_id, finding = excluded.finding
     returning (xmax = 0) as fresh`,
    [account.id, scan.endpoint_id, scan.id, findingId, JSON.stringify(finding), note],
  )
  // Mail only the first time, so editing the note cannot be used to flood the inbox.
  if (saved?.fresh) {
    const sent = await sendFalsePositiveMail({ reporter: account.email, url: scan.url, finding, note })
    if (!sent.ok) console.error('false positive mail failed:', sent.error)
  }
  return NextResponse.json({ ok: true })
}
