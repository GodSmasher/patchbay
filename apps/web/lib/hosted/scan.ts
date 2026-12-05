import { ALL_CHECKS, auditTarget, score, letterGrade } from '@patchbay-nebius/audit-core'
import { one, query } from './db'
import { decryptSecret } from './crypto'
import { diffScans, type ScanDiff, type ScanState, type SlimFinding, type SlimTool } from './diff'
import { sendRegressionMail } from './mail'

/**
 * Runs one scan of a monitored endpoint, stores it, diffs it against the
 * previous successful scan and — when it got worse — emails the owner.
 *
 * Reports of hosted scans stay private: they are not written to the public
 * report store, because an authenticated scan can see tools the public can't.
 */

export interface EndpointRow {
  id: string
  account_id: string
  url: string
  auth_token_enc: string | null
  alerts_enabled: boolean
  last_scanned_at: Date | null
  last_manual_at: Date | null
  created_at: Date
  public_enabled: boolean
  public_slug: string | null
}

export interface ScanRow {
  id: string
  scanned_at: Date
  trigger: string
  ok: boolean
  error: string | null
  score: number | null
  grade: string | null
  summary: Record<string, number> | null
  findings: SlimFinding[] | null
  tools: SlimTool[] | null
  diff: ScanDiff | null
  alerted: boolean
  checks: string[] | null
}

const SEV_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

const clip = (s: string | undefined, n: number): string | undefined =>
  s ? (s.length > n ? s.slice(0, n - 1) + '…' : s) : undefined

function paramsOf(schema: Record<string, unknown> | undefined): Array<{ name: string; type: string }> {
  const props = schema?.['properties']
  if (!props || typeof props !== 'object') return []
  return Object.entries(props as Record<string, unknown>)
    .slice(0, 40)
    .map(([name, def]) => {
      const t = (def as { type?: unknown } | null)?.type
      return { name, type: typeof t === 'string' ? t : Array.isArray(t) ? t.join(' | ') : 'any' }
    })
}

function requiredOf(schema: Record<string, unknown> | undefined): string[] {
  const req = schema?.['required']
  return Array.isArray(req) ? req.filter((r): r is string => typeof r === 'string').sort() : []
}

export async function runScan(endpoint: EndpointRow, trigger: 'schedule' | 'manual' | 'first'): Promise<ScanRow> {
  let state: ScanState | null = null
  let summary: Record<string, number> | null = null
  let error: string | null = null

  try {
    let authToken: string | undefined
    if (endpoint.auth_token_enc) {
      try {
        authToken = decryptSecret(endpoint.auth_token_enc)
      } catch {
        throw new Error('the stored bearer token could not be read. Save it again in settings')
      }
    }
    const report = await auditTarget(endpoint.url, { timeoutMs: 8000, authToken })
    const remote = report.snapshot.remote
    if (!remote?.reachable) throw new Error('endpoint was not reachable')
    const num = score(report.summary)
    summary = report.summary
    state = {
      score: num,
      grade: letterGrade(num),
      findings: report.findings
        .map((f) => ({
          id: f.id,
          severity: f.severity,
          title: f.title,
          docsUrl: f.docsUrl,
          verification: f.verification,
          fix: f.fix,
          evidence: clip(f.evidence, 700),
          remediation: clip(f.remediation, 900),
          reproductionSteps: clip(f.reproductionSteps, 900),
        }))
        .sort((a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9) || a.id.localeCompare(b.id)),
      tools: (remote.tools ?? [])
        .map((t) => ({ name: t.name, description: t.description ?? '', required: requiredOf(t.inputSchema), params: paramsOf(t.inputSchema) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      checks: ALL_CHECKS.map((c) => c.id).sort(),
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 500)
  }

  const prev = await one<ScanRow>(
    `select * from scans where endpoint_id = $1 and ok order by scanned_at desc limit 1`,
    [endpoint.id],
  )
  const diff =
    state && prev && prev.score !== null && prev.grade
      ? diffScans({ score: prev.score, grade: prev.grade, findings: prev.findings ?? [], tools: prev.tools ?? [], checks: prev.checks ?? undefined }, state)
      : null

  const saved = await one<ScanRow>(
    `insert into scans (endpoint_id, trigger, ok, error, score, grade, summary, findings, tools, diff, checks)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     returning *`,
    [
      endpoint.id,
      trigger,
      state !== null,
      error,
      state?.score ?? null,
      state?.grade ?? null,
      summary ? JSON.stringify(summary) : null,
      state ? JSON.stringify(state.findings) : null,
      state ? JSON.stringify(state.tools) : null,
      diff ? JSON.stringify(diff) : null,
      state?.checks ? JSON.stringify(state.checks) : null,
    ],
  )
  await query(
    `update endpoints set last_scanned_at = now()${trigger === 'manual' ? ', last_manual_at = now()' : ''} where id = $1`,
    [endpoint.id],
  )

  if (saved && diff?.worse && endpoint.alerts_enabled) {
    const owner = await one<{ email: string }>('select email from accounts where id = $1', [endpoint.account_id])
    if (owner) {
      const sent = await sendRegressionMail({ email: owner.email, url: endpoint.url, diff })
      if (sent.ok) {
        await query('update scans set alerted = true where id = $1', [saved.id])
        saved.alerted = true
      } else {
        console.error('regression mail failed:', sent.error)
      }
    }
  }
  return saved as ScanRow
}

/** Endpoints whose plan says they are due for a scheduled rescan. */
export async function dueEndpoints(limit: number): Promise<EndpointRow[]> {
  return query<EndpointRow>(
    `select e.* from endpoints e
     join accounts a on a.id = e.account_id
     where (a.plan = 'single' and (e.last_scanned_at is null or e.last_scanned_at < now() - interval '7 days' + interval '1 hour'))
        or (a.plan in ('team','enterprise') and (e.last_scanned_at is null or e.last_scanned_at < now() - interval '1 day' + interval '1 hour'))
     order by e.last_scanned_at nulls first
     limit $1`,
    [limit],
  )
}
