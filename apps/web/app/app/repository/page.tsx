import Link from 'next/link'
import { SEV_CLASS } from '@/components/glow'
import { RepoActions, RepoPicker } from '@/components/hosted/forms'
import { PageTitle, Stat, when } from '@/components/hosted/views'
import { requireEndpoint } from '@/lib/hosted/require'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const WRAP = 'mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10'

const ADDS: Array<[string, string]> = [
  ['secrets in the repository', 'API keys, tokens and private keys committed to the code.'],
  ['dependencies with known holes', 'Every pinned package in package-lock.json and requirements.txt, looked up in the public vulnerability database osv.dev.'],
  ['dangerous code patterns', 'Shell commands built from variables, eval, unsafe deserialisation, switched-off TLS checks. Marked as “needs review”: a person should confirm them.'],
  ['a scan after every push', 'Each push to the default branch is scanned within minutes, and you hear about it when it adds findings.'],
]

/** What GitHub's redirect told us, in words. */
const FLASH: Record<string, [string, boolean]> = {
  connected: ['Connected. The first scan starts within ten minutes, or use “scan now”.', true],
  choose: ['Connected. Pick the repository that belongs to this server.', true],
  'no-repos': ['The app was installed without access to any repository. Give it one on GitHub, then connect again.', false],
  cancelled: ['Nothing was installed on GitHub.', false],
  expired: ['That link was too old or did not belong to this account. Please start again.', false],
  'not-yours': ['GitHub says your GitHub account has no access to that installation, so we did not connect it.', false],
  'no-authorization': ['GitHub did not confirm who you are, so we did not connect anything. Please start again.', false],
  failed: ['GitHub could not be reached. Nothing was changed; please try again.', false],
  unavailable: ['The GitHub connection is not available yet.', false],
  'no-plan': ['Connecting a repository needs an active plan.', false],
}

const KIND_LABEL: Record<string, string> = { secret: 'secret', dependency: 'dependency', code: 'code' }
const TRIGGER: Record<string, string> = { connect: 'first scan', push: 'push', schedule: 'scheduled', manual: 'manual' }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`

export default async function RepositoryPage({ searchParams }: { searchParams: { github?: string } }) {
  const d = await requireEndpoint()
  const { endpoint, repo, repoScans, repoLatest, githubLive, limits } = d
  const host = new URL(endpoint.url).host
  // The note from GitHub's redirect stays in the address after the next step,
  // so "pick one" and "connected" are only shown while they are still true.
  const code = searchParams.github ?? ''
  const stale = (code === 'choose' && Boolean(repo?.github_repo_id)) || (code === 'connected' && repoScans.length > 0) || ((code === 'choose' || code === 'connected') && !repo)
  const flash = code && !stale ? FLASH[code] : undefined
  const active = limits.maxEndpoints > 0
  const findings = repoLatest?.findings ?? []
  const stats = repoLatest?.stats
  const latest = repoScans[0] ?? null
  const newKeys = new Set(repoLatest?.diff?.newFindings.map((f) => f.key) ?? [])
  const bySev = (['critical', 'high', 'medium', 'low'] as const).map((s) => ({ s, n: findings.filter((f) => f.severity === s).length })).filter((x) => x.n > 0)

  return (
    <main className={WRAP}>
      <PageTitle
        eyebrow={host}
        title="repository"
        note="The scan of your URL sees what the server shows from outside. The repository behind it shows what is in the code."
      />

      {flash && (
        <p role="status" className={`g-glass ${flash[1] ? 'g-tint-b' : 'g-tint-o'} rounded-2xl px-5 py-4 text-sm`}>{flash[0]}</p>
      )}

      {/* A · not connected */}
      {!repo && (
        <>
          <section className="g-glass g-tint-b grid gap-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-center">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-3xl">connect github</h2>
                {!githubLive && <span className="g-sev g-sev-info">not available yet</span>}
              </div>
              <p className="mt-3 max-w-lg text-sm leading-relaxed text-ink-soft">
                You pick the repository on GitHub and give read access to its code. We never write to it, never open pull requests, and never run, install or build anything from it. No source code is stored here — only the findings.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 lg:justify-end">
              {githubLive && active ? (
                <a href="/api/app/github/connect" className="g-btn g-btn-w">connect github</a>
              ) : (
                <button type="button" disabled className="g-btn g-btn-w">connect github</button>
              )}
              {githubLive && !active && <span className="text-xs text-ink-mute">needs an active plan</span>}
            </div>
          </section>
          <section>
            <h2 className="text-[clamp(28px,3.5vw,36px)] leading-none">what it adds</h2>
            <ol className="mt-4 grid gap-3 sm:grid-cols-2">
              {ADDS.map(([title, text], i) => (
                <li key={title} className="g-glass rounded-[18px] p-5">
                  <span className="font-mono text-xs text-ink-mute">{String(i + 1).padStart(2, '0')}</span>
                  <p className="mt-2 text-[15px] text-ink">{title}</p>
                  <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-ink-mute">Not included yet: mapping each tool to the code behind it. That comes later.</p>
          </section>
        </>
      )}

      {/* B · installed, no repository picked */}
      {repo && !repo.github_repo_id && (
        <section className="g-glass g-tint-b p-6 sm:p-8">
          <h2 className="text-3xl">which repository is this server?</h2>
          <p className="mb-5 mt-3 max-w-lg text-sm leading-relaxed text-ink-soft">The app can read more than one repository. Pick the one behind {host}.</p>
          <RepoPicker />
          <div className="mt-6"><RepoActions canScan={false} /></div>
        </section>
      )}

      {/* C · connected */}
      {repo?.github_repo_id && (
        <>
          <section className="g-glass flex flex-wrap items-center justify-between gap-4 p-6">
            <div className="min-w-0">
              <p className="break-all font-mono text-[15px] text-ink">{repo.full_name}</p>
              <p className="mt-1 font-mono text-xs text-ink-mute">
                {repo.default_branch}
                {repo.last_sha ? ` · ${repo.last_sha.slice(0, 7)}` : ''} · {repo.is_private ? 'private' : 'public'} · read-only access
              </p>
              <p className="mt-2 text-xs text-ink-soft">
                {repo.pending_sha
                  ? `A push (${repo.pending_sha.slice(0, 7)}) is waiting to be scanned.`
                  : latest
                    ? `Last scanned ${when(latest.scanned_at)}.`
                    : 'Not scanned yet. The first scan starts within ten minutes.'}
              </p>
            </div>
            <RepoActions canScan={active && githubLive} />
          </section>

          {latest && !latest.ok && (
            <p role="status" className="g-glass g-tint-o rounded-2xl px-5 py-4 text-sm">
              <span className="g-sev g-sev-critical mr-3">last scan failed</span>
              {latest.error ?? 'unknown error'}. {repoLatest ? 'Showing the last successful scan.' : ''}
            </p>
          )}

          {repoLatest && stats && (
            <>
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="findings in code" value={String(findings.length)} note={bySev.length ? bySev.map((x) => `${x.n} ${x.s}`).join(' · ') : 'nothing found'} />
                <Stat
                  label="dependencies checked"
                  value={stats.dependencyCheck === 'ok' ? String(stats.dependencies) : '—'}
                  note={
                    stats.dependencyCheck === 'ok'
                      ? `${findings.filter((f) => f.kind === 'dependency').length} with a published vulnerability`
                      : stats.dependencyCheck === 'failed'
                        ? 'osv.dev could not be reached — not checked this time'
                        : 'no package-lock.json or requirements.txt found'
                  }
                />
                <Stat label="files read" value={String(stats.filesRead)} note={`of ${stats.filesInRepo} in the repository${stats.truncated ? ' (limit reached)' : ''}`} />
                <Stat label="scans on record" value={String(repoScans.length)} note={repoLatest.sha ? `latest at ${repoLatest.sha.slice(0, 7)}` : ''} />
              </section>

              <section className="grid gap-x-6 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start">
                <div className="min-w-0">
                  <h2 className="text-[clamp(28px,3.5vw,36px)] leading-none">findings in code</h2>
                  {findings.length === 0 && <p className="mt-3 text-sm text-ink-soft">Nothing found in what we read.</p>}
                  <div className="mt-4 flex flex-col gap-3">
                    {findings.map((f, i) => (
                      <details key={`${f.key}-${i}`} className="g-glass group rounded-[18px] open:border-white/20" open={i === 0}>
                        <summary className="flex cursor-pointer list-none items-start justify-between gap-4 p-5 [&::-webkit-details-marker]:hidden">
                          <span className="min-w-0">
                            <span className="font-mono text-xs text-ink-mute">{f.id} · {KIND_LABEL[f.kind] ?? f.kind}</span>
                            <span className="mt-1 block text-[15px] leading-snug text-ink">{f.title}</span>
                            {f.path && <span className="mt-1.5 block break-all font-mono text-xs text-[#ffb38a]">{f.path}{f.line ? `:${f.line}` : ''}</span>}
                          </span>
                          <span className="flex flex-none flex-wrap items-center justify-end gap-2 pt-0.5">
                            {newKeys.has(f.key) && <span className="g-sev g-sev-medium">new</span>}
                            {f.needsReview && <span className="g-sev g-sev-info">needs review</span>}
                            <span className={SEV_CLASS[f.severity]}>{f.severity}</span>
                          </span>
                        </summary>
                        <div className="flex flex-col gap-4 border-t border-white/[.07] px-5 pb-5 pt-4 text-sm leading-relaxed">
                          <div>
                            <p className="text-xs text-ink-mute">{f.kind === 'dependency' ? 'advisories' : f.kind === 'code' ? 'the line' : 'what we saw'}</p>
                            <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs text-ink-soft">{f.evidence}</p>
                          </div>
                          <div>
                            <p className="text-xs text-ink-mute">how to fix it</p>
                            <p className="mt-1 text-ink-soft">{f.fix}</p>
                          </div>
                          {f.needsReview && <p className="text-xs text-ink-mute">This is a pattern match on one line, not proof of a vulnerability. Check whether a tool argument can reach it.</p>}
                          {f.docsUrl && (
                            <p className="text-xs"><Link href={f.docsUrl} target="_blank" rel="noopener" className="text-[#ffb38a] hover:text-white">{f.kind === 'dependency' ? 'advisory at osv.dev' : `reference for ${f.id}`}</Link></p>
                          )}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>

                <div className="g-glass p-6">
                  <h2 className="text-2xl">latest scans</h2>
                  <ol className="mt-3">
                    {repoScans.slice(0, 8).map((s) => (
                      <li key={s.id} className="flex items-start justify-between gap-3 border-b border-white/[.07] py-3 last:border-b-0">
                        <span className="min-w-0">
                          <span className="block truncate text-sm text-ink">{s.commit_message || (s.ok ? 'no commit message' : 'scan did not run')}</span>
                          <span className="mt-1 block font-mono text-xs text-ink-mute">{s.sha ? `${s.sha.slice(0, 7)} · ` : ''}{TRIGGER[s.trigger] ?? s.trigger} · {when(s.scanned_at)}</span>
                        </span>
                        {!s.ok ? (
                          <span className="g-sev g-sev-high flex-none">failed</span>
                        ) : !s.diff ? (
                          <span className="g-sev g-sev-info flex-none">baseline</span>
                        ) : s.diff.newFindings.length ? (
                          <span className="g-sev g-sev-high flex-none">{plural(s.diff.newFindings.length, 'new finding')}</span>
                        ) : s.diff.fixed.length ? (
                          <span className="g-sev g-sev-low flex-none">{s.diff.fixed.length} fixed</span>
                        ) : (
                          <span className="g-sev g-sev-info flex-none">no change</span>
                        )}
                      </li>
                    ))}
                  </ol>
                </div>
              </section>
              <p className="text-xs text-ink-mute">
                Findings in code do not change the grade of {host}: the grade is what the public scan of the URL sees. Development-only npm packages are not checked.
              </p>
            </>
          )}
        </>
      )}
    </main>
  )
}
