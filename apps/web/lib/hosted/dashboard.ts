import { cache } from 'react'
import { ALL_CHECKS } from '@patchbay-nebius/audit-core'
import { secretsConfigured } from './crypto'
import { dbConfigured, one, query } from './db'
import type { ToolChange } from './diff'
import { PLANS } from './plans'
import { githubConfigured } from './github'
import type { RepoRow, RepoScanRow } from './repo-scan'
import type { EndpointRow, ScanRow } from './scan'
import { currentAccount } from './session'

const HISTORY = 26

/**
 * Everything the pages under /app show, loaded once per request. `cache`
 * makes the layout (sidebar) and the page share the same result instead of
 * querying twice. Returns null when nobody is signed in.
 */
export const loadDashboard = cache(async () => {
  if (!dbConfigured()) return null
  const account = await currentAccount()
  if (!account) return null

  const limits = PLANS[account.plan]
  const endpoint = await one<EndpointRow>('select * from endpoints where account_id = $1 order by created_at limit 1', [account.id])
  const scans = endpoint
    ? await query<ScanRow>('select * from scans where endpoint_id = $1 order by scanned_at desc limit $2', [endpoint.id, HISTORY])
    : []
  const latest = scans[0] ?? null
  const latestOk = scans.find((s) => s.ok) ?? null
  const okScans = scans.filter((s) => s.ok && s.score !== null).reverse()
  const diff = latestOk?.diff ?? null
  const findings = latestOk?.findings ?? []
  const tools = latestOk?.tools ?? []
  const flagged = new Set(findings.map((f) => f.id))
  const reports = endpoint
    ? await query<{ finding_id: string; status: string; created_at: Date }>('select finding_id, status, created_at from finding_reports where endpoint_id = $1', [endpoint.id])
    : []
  const repo = endpoint ? await one<RepoRow>('select * from repos where endpoint_id = $1', [endpoint.id]) : null
  const repoScans = repo
    ? await query<RepoScanRow>('select * from repo_scans where repo_id = $1 order by scanned_at desc limit 20', [repo.id])
    : []
  const toolMark = new Map<string, ToolChange['what']>()
  for (const c of diff?.toolChanges ?? []) if (c.what !== 'removed' && !toolMark.has(c.tool)) toolMark.set(c.tool, c.what)

  return {
    account,
    limits,
    endpoint,
    scans,
    latest,
    latestOk,
    okScans,
    diff,
    findings,
    tools,
    newIds: new Set(diff?.newFindings.map((f) => f.id) ?? []),
    clean: ALL_CHECKS.filter((c) => !flagged.has(c.id)).sort((a, b) => a.id.localeCompare(b.id)),
    sevCount: (['critical', 'high', 'medium', 'low', 'info'] as const)
      .map((sev) => ({ sev, n: findings.filter((f) => f.severity === sev).length }))
      .filter((x) => x.n > 0),
    toolMark,
    /** The connected GitHub repository, its scans (newest first) and the latest successful one. */
    repo,
    repoScans,
    repoLatest: repoScans.find((s) => s.ok) ?? null,
    githubLive: githubConfigured(),
    /** Findings the owner reported as wrong, by finding id. */
    reported: new Map(reports.map((r) => [r.finding_id, r])),
    nextScan:
      endpoint?.last_scanned_at && limits.rescanEveryDays > 0
        ? new Date(endpoint.last_scanned_at.getTime() + limits.rescanEveryDays * 86_400_000)
        : null,
    privateAuth: secretsConfigured(),
  }
})

type Loaded = NonNullable<Awaited<ReturnType<typeof loadDashboard>>>
export type Dashboard = Loaded
/** A dashboard that is known to have an endpoint (the sub-pages need one). */
export type EndpointDashboard = Loaded & { endpoint: EndpointRow }
