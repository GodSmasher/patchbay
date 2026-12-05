import { one, query } from './db'
import { downloadTarball, GithubError, headCommit, installationToken } from './github'
import { sendRepoAlertMail } from './mail'
import { analyze, diffRepo, wanted, type RepoDiff, type RepoFinding, type RepoStats } from './source/analyze'
import { DEFAULT_LIMITS, untar } from './source/untar'

/**
 * Scans the connected repository at the head of its default branch, stores
 * the findings, compares them with the previous scan and — when a push
 * added findings of medium or above — emails the owner.
 */

export interface RepoRow {
  id: string
  account_id: string
  endpoint_id: string
  installation_id: string // bigint comes back as text from pg
  github_repo_id: string | null
  full_name: string | null
  default_branch: string | null
  is_private: boolean | null
  pending_sha: string | null
  pending_since: Date | null
  last_sha: string | null
  last_scanned_at: Date | null
  last_manual_at: Date | null
  created_at: Date
}

export interface RepoScanRow {
  id: string
  scanned_at: Date
  trigger: string
  sha: string | null
  commit_message: string | null
  ok: boolean
  error: string | null
  findings: RepoFinding[] | null
  stats: RepoStats | null
  diff: RepoDiff | null
  alerted: boolean
}

/** What the owner sees when a scan did not run. */
function readableError(e: unknown): string {
  if (e instanceof GithubError) {
    if (e.status === 401 || e.status === 403 || e.status === 404) return 'GitHub no longer lets the app read this repository. Check the app\'s access on GitHub, or connect again'
    return 'GitHub could not be reached'
  }
  const message = (e as Error).message ?? 'unknown error'
  if (/timeout|aborted/i.test(message)) return 'GitHub took too long to answer'
  if (/maxOutputLength|Cannot create a Buffer|larger than/i.test(message)) return 'the repository is larger than we scan'
  return message.slice(0, 300)
}

export type RepoTrigger = 'connect' | 'push' | 'schedule' | 'manual'

export async function runRepoScan(repo: RepoRow, trigger: RepoTrigger): Promise<RepoScanRow | null> {
  if (!repo.github_repo_id || !repo.full_name || !repo.default_branch) return null

  let sha: string | null = null
  let message: string | null = null
  let findings: RepoFinding[] | null = null
  let stats: RepoStats | null = null
  let error: string | null = null
  try {
    // A token for this one repository, read-only, valid for an hour.
    const token = await installationToken(Number(repo.installation_id), Number(repo.github_repo_id))
    const head = await headCommit(token, repo.full_name, repo.default_branch)
    sha = head.sha
    message = head.message
    const archive = untar(await downloadTarball(token, repo.full_name, head.sha), wanted, { ...DEFAULT_LIMITS, maxFileBytes: 8 * 1024 * 1024 })
    const result = await analyze(archive.files, archive)
    findings = result.findings
    stats = result.stats
  } catch (e) {
    console.error('repo scan failed:', repo.full_name, (e as Error).message)
    error = readableError(e)
  }

  const prev = await one<RepoScanRow>('select * from repo_scans where repo_id = $1 and ok order by scanned_at desc limit 1', [repo.id])
  const depsComparable = stats?.dependencyCheck !== 'failed' && prev?.stats?.dependencyCheck !== 'failed'
  const diff = findings && prev?.findings ? diffRepo(prev.findings, findings, depsComparable) : null

  // A failed scan keeps a waiting push for the next run, but not forever:
  // after three failures in a row we stop retrying until the next push.
  const recent = await query<{ ok: boolean }>('select ok from repo_scans where repo_id = $1 order by scanned_at desc limit 2', [repo.id])
  const giveUp = findings === null && recent.length === 2 && recent.every((r) => !r.ok)

  const saved = await one<RepoScanRow>(
    `insert into repo_scans (repo_id, trigger, sha, commit_message, ok, error, findings, stats, diff)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
    [repo.id, trigger, sha, message, findings !== null, error, findings ? JSON.stringify(findings) : null, stats ? JSON.stringify(stats) : null, diff ? JSON.stringify(diff) : null],
  )
  // We scanned the head of the branch, which contains every push known when
  // we started. So the waiting push is done — unless another one arrived
  // while we were scanning (pending_sha changed), which stays for the next run.
  const done = findings !== null || giveUp
  await query(
    `update repos set last_scanned_at = now(), last_sha = coalesce($2, last_sha),
       pending_sha = case when $3 and pending_sha is not distinct from $4 then null else pending_sha end,
       pending_since = case when $3 and pending_sha is not distinct from $4 then null else pending_since end
       ${trigger === 'manual' ? ', last_manual_at = now()' : ''}
     where id = $1`,
    [repo.id, findings !== null ? sha : null, done, repo.pending_sha],
  )

  if (saved && diff?.worse) {
    const owner = await one<{ email: string; alerts_enabled: boolean }>(
      'select a.email, e.alerts_enabled from endpoints e join accounts a on a.id = e.account_id where e.id = $1',
      [repo.endpoint_id],
    )
    if (owner?.alerts_enabled) {
      const sent = await sendRepoAlertMail({
        email: owner.email,
        repo: repo.full_name,
        sha: sha ?? '',
        commitMessage: message ?? '',
        findings: diff.newFindings.filter((f) => f.severity !== 'low' && f.severity !== 'info'),
      })
      if (sent.ok) {
        await query('update repo_scans set alerted = true where id = $1', [saved.id])
        saved.alerted = true
      } else {
        console.error('repo alert mail failed:', sent.error)
      }
    }
  }
  return saved
}

/**
 * Repositories to scan now: a push is waiting, the repository was just
 * connected, or the plan's interval has passed (new advisories appear for
 * old code, so an unchanged repository is still rescanned).
 */
export async function dueRepos(limit: number): Promise<Array<RepoRow & { reason: RepoTrigger }>> {
  return query<RepoRow & { reason: RepoTrigger }>(
    `select r.*,
            case when r.last_scanned_at is null then 'connect' when r.pending_sha is not null then 'push' else 'schedule' end as reason
       from repos r
       join accounts a on a.id = r.account_id
      where r.github_repo_id is not null
        and a.plan in ('single','team','enterprise')
        and (r.last_scanned_at is null
          or r.pending_sha is not null
          or (a.plan = 'single' and r.last_scanned_at < now() - interval '7 days')
          or (a.plan in ('team','enterprise') and r.last_scanned_at < now() - interval '1 day'))
      order by r.pending_since nulls last, r.last_scanned_at nulls first
      limit $1`,
    [limit],
  )
}
