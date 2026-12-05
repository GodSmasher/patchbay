import { NextResponse } from 'next/server'
import { query } from '@/lib/hosted/db'
import { verifyGithubSignature } from '@/lib/hosted/github'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /api/github/webhook — the GitHub App's webhook.
 *
 *   push                       to the default branch of a connected repository
 *                              → mark it for scanning (the cron picks it up
 *                              within minutes; GitHub wants an answer in 10 s)
 *   installation deleted       → forget every repository of that installation
 *   installation_repositories  → forget a repository the app lost access to
 *
 * Unsigned or wrongly signed requests are rejected. Handling the same event
 * twice is harmless: marking twice changes nothing.
 */

interface Payload {
  ref?: string
  after?: string
  deleted?: boolean
  action?: string
  repository?: { id?: number; default_branch?: string }
  installation?: { id?: number }
  repositories_removed?: Array<{ id?: number }>
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return NextResponse.json({ error: 'github is not configured' }, { status: 503 })
  const body = await request.text()
  if (!verifyGithubSignature(body, request.headers.get('x-hub-signature-256'), secret)) {
    return NextResponse.json({ error: 'bad signature' }, { status: 401 })
  }
  let p: Payload
  try {
    p = JSON.parse(body) as Payload
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }
  const event = request.headers.get('x-github-event')
  const installationId = p.installation?.id

  if (event === 'push' && p.repository?.id && p.after && !p.deleted) {
    const rows = await query(
      `update repos set pending_sha = $2, pending_since = coalesce(pending_since, now())
        where github_repo_id = $1 and $3 = 'refs/heads/' || default_branch
        returning id`,
      [p.repository.id, p.after, p.ref ?? ''],
    )
    return NextResponse.json({ ok: true, marked: rows.length })
  }
  if (event === 'installation' && p.action === 'deleted' && installationId) {
    const rows = await query('delete from repos where installation_id = $1 returning id', [installationId])
    return NextResponse.json({ ok: true, removed: rows.length })
  }
  if (event === 'installation_repositories' && p.action === 'removed' && installationId) {
    const ids = (p.repositories_removed ?? []).map((r) => r.id).filter((id): id is number => typeof id === 'number')
    const rows = ids.length
      ? await query('delete from repos where installation_id = $1 and github_repo_id = any($2::bigint[]) returning id', [installationId, ids])
      : []
    return NextResponse.json({ ok: true, removed: rows.length })
  }
  return NextResponse.json({ ok: true, ignored: event })
}
