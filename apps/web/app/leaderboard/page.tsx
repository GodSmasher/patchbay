import type { Metadata } from 'next'
import Link from 'next/link'
import { loadLeaderboardSnapshot, type LeaderboardEntry, type LeaderboardGrade } from '@/lib/leaderboard-store'
import { normalizeEntries } from '@/lib/leaderboard-grade'
import { NewsletterSignup } from '@/components/newsletter-signup'
import { SiteShell } from '@/components/site-shell'
import { GlowShape } from '@/components/glow'
import { LeaderboardTable } from '@/components/leaderboard-table'
import {
  GRADES,
  KIND_TEXT,
  featuredEntries,
  filterEntries,
  paginate,
  parseQuery,
  queryHref,
  snapshotHasKinds,
  summarizeKinds,
} from '@/lib/leaderboard-groups'

export const runtime = 'nodejs'
export const revalidate = 60

const SITE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'
const TITLE = 'MCP Server Security Leaderboard · patchbay'
const DESCRIPTION =
  'Letter grades for public MCP servers based on OAuth 2.1 conformance, transport-security headers and manifest-drift signals. Updated weekly from a passive patchbay audit sweep.'

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/leaderboard' },
  openGraph: {
    type: 'website',
    url: SITE_URL + '/leaderboard',
    title: TITLE,
    description: DESCRIPTION,
    images: [{ url: '/leaderboard/opengraph-image', width: 1200, height: 630, alt: 'patchbay MCP leaderboard' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: [SITE_URL + '/leaderboard/opengraph-image'],
  },
}

// Bar colours for the grade distribution, matching the .g-grade-* chips.
const GRADE_BAR: Record<LeaderboardGrade, string> = {
  A: '#ffffff',
  B: '#9fa8ff',
  C: '#ffcfb3',
  D: '#ff8a55',
  F: '#ff6a2b',
}

function gradeCounts(entries: LeaderboardEntry[]): Record<LeaderboardGrade, number> {
  const out: Record<LeaderboardGrade, number> = { A: 0, B: 0, C: 0, D: 0, F: 0 }
  for (const e of entries) if (e.reachable) out[e.grade] += 1
  return out
}

export default async function LeaderboardPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const query = parseQuery(await props.searchParams)
  const snapshot = await loadLeaderboardSnapshot()
  const fullSnapshot = await loadLeaderboardSnapshot(true)
  const embargoedCount = fullSnapshot && snapshot ? fullSnapshot.entries.length - snapshot.entries.length : 0
  if (!snapshot) {
    return (
      <SiteShell>
        <main className="mx-auto max-w-6xl px-5 py-20 sm:px-8">
          <h1 className="text-6xl">mcp security leaderboard</h1>
          <p className="mt-4 text-ink-soft">No snapshot uploaded yet. Run <code>scripts/leaderboard-upload.ts</code> against a sweep JSON to populate.</p>
        </main>
      </SiteShell>
    )
  }

  // Regrade on read: single source of truth for score/grade is the
  // canonical audit-core helpers (see lib/leaderboard-grade.ts). This
  // repairs the old divergent crawler-stored values for already-ingested
  // entries so the leaderboard table matches what a fresh scan would say.
  const entries = normalizeEntries(snapshot.entries)
  const reachable = entries
    .filter((e) => e.reachable)
    .sort((x, y) => x.score - y.score || x.host.localeCompare(y.host))
  const unreachable = entries.filter((e) => !e.reachable)
  const counts = gradeCounts(entries)
  const capturedDate = snapshot.capturedAt.slice(0, 10)

  const itemList = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'patchbay MCP Security Leaderboard',
    numberOfItems: reachable.length,
    itemListElement: reachable.slice(0, 50).map((e, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: `${SITE_URL}/leaderboard/${e.slug}`,
      name: e.host,
    })),
  }

  const maxCount = Math.max(1, ...(['A', 'B', 'C', 'D', 'F'] as const).map((g) => counts[g]))

  // Everything below is worked out on the server. The browser gets one
  // page of rows, not the whole snapshot.
  const hasKinds = snapshotHasKinds(reachable)
  const kinds = hasKinds ? summarizeKinds(reachable) : []
  const featured = query.page === 1 && !query.q && !query.kind && !query.grade ? featuredEntries(reachable) : []
  const page = paginate(filterEntries(reachable, query), query.page)
  const filterActive = Boolean(query.kind || query.grade || query.q)

  return (
    <SiteShell>
      <main>
        <section className="relative">
          <GlowShape className="right-[-80px] top-[-60px] h-[300px] w-[300px] sm:right-[4%] lg:h-[520px] lg:w-[540px]" />
          <div className="relative z-10 mx-auto grid max-w-6xl gap-10 px-5 pb-10 pt-14 sm:px-8 lg:grid-cols-[7fr_5fr] lg:items-end lg:pt-20">
            <div>
              <p className="g-eyebrow">audited {capturedDate} · rescanned weekly</p>
              <h1 className="mt-6 text-[clamp(60px,10vw,112px)] leading-[.92]">
                <span className="block">mcp server</span>
                <span className="block">security</span>
                <span className="block pl-[0.5em] lg:pl-[1.3em]">leaderboard</span>
              </h1>
              <p className="mt-8 max-w-xl text-[17px] leading-relaxed text-ink-soft">
                {reachable.length} of {snapshot.cohortSize} public MCP servers. Passive checks only — OAuth
                metadata, response headers, manifest drift. No tool calls, no OAuth flows against
                third-party servers.
                {embargoedCount > 0 && (
                  <>
                    {' '}
                    <span
                      title="Under coordinated-disclosure embargo: operator notified, 90-day fix window running."
                      className="text-[#ffb38a]"
                    >
                      {embargoedCount} entr{embargoedCount === 1 ? 'y' : 'ies'} under disclosure embargo.
                    </span>
                  </>
                )}
              </p>
              <p className="mt-3 text-sm text-ink-mute">
                Also: <Link href="/cve" className="text-[#ffb38a] hover:text-white">CVE database</Link> ·{' '}
                <Link href="/about-crawler" className="text-[#ffb38a] hover:text-white">about the crawler</Link>
              </p>
            </div>

            <div className="g-glass flex flex-col gap-3 bg-[rgba(10,10,13,.75)] p-6">
              <span className="text-[11px] uppercase tracking-[.12em] text-ink-mute">grade distribution</span>
              {(['A', 'B', 'C', 'D', 'F'] as const).map((g, i) => (
                <div key={g} className="grid grid-cols-[34px_1fr_44px] items-center gap-3 text-sm">
                  <span className={`g-grade g-grade-${g}`} style={{ width: 28, height: 28, fontSize: 14 }}>{g}</span>
                  <div className="h-1.5 rounded-full bg-white/[.08]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${(counts[g] / maxCount) * 100}%`,
                        minWidth: counts[g] > 0 ? 6 : 0,
                        background: GRADE_BAR[g],
                        animation: `g-bar 1.2s ${i * 0.1}s ease both`,
                      }}
                    />
                  </div>
                  <b className="text-right font-medium tabular-nums">{counts[g]}</b>
                </div>
              ))}
              {unreachable.length > 0 && (
                <span className="text-xs text-ink-mute">{unreachable.length} hosts unreachable, not scored</span>
              )}
            </div>
          </div>
        </section>

        {featured.length > 0 && (
          <section className="relative z-10 mx-auto max-w-6xl px-5 pb-10 sm:px-8">
            <p className="g-eyebrow">names you know</p>
            <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {featured.map((e) => (
                <li key={e.slug}>
                  <Link
                    href={`/leaderboard/${e.slug}`}
                    className="g-glass flex items-center justify-between gap-3 px-4 py-3 hover:border-white/30"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-mono text-[13px] text-ink">{e.host}</span>
                      <span className="text-[11.5px] text-ink-mute">
                        {e.score}{e.kind ? ` · ${KIND_TEXT[e.kind].short}` : ''}
                      </span>
                    </span>
                    <span className={`g-grade g-grade-${e.grade}`}>{e.grade}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {hasKinds && (
          <section className="relative z-10 mx-auto max-w-6xl px-5 pb-10 sm:px-8">
            <p className="g-eyebrow">by type of server</p>
            <div className="mt-4 grid gap-4 lg:grid-cols-3">
              {kinds.map((k) => {
                const active = query.kind === k.kind
                const weak = k.grades.D + k.grades.F
                return (
                  <Link
                    key={k.kind}
                    href={queryHref({ kind: active ? undefined : k.kind })}
                    aria-current={active ? 'true' : undefined}
                    className={`g-glass flex flex-col gap-3 p-6 hover:border-white/30 ${active ? 'border-white/40' : ''}`}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="text-xl">{KIND_TEXT[k.kind].label}</span>
                      <b className="font-display text-3xl tabular-nums">{k.total.toLocaleString('en-US')}</b>
                    </span>
                    <span className="text-sm leading-relaxed text-ink-soft">{KIND_TEXT[k.kind].about}</span>
                    <span className="flex h-1.5 overflow-hidden rounded-full bg-white/[.08]" aria-hidden="true">
                      {GRADES.map((g) => (
                        <span
                          key={g}
                          style={{ width: k.total ? `${(k.grades[g] / k.total) * 100}%` : 0, background: GRADE_BAR[g] }}
                        />
                      ))}
                    </span>
                    <span className="text-[11.5px] text-ink-mute tabular-nums">
                      {k.grades.A.toLocaleString('en-US')} graded A · {weak.toLocaleString('en-US')} graded D or F
                      {active ? ' · showing these below' : ''}
                    </span>
                  </Link>
                )
              })}
            </div>
          </section>
        )}

        <section id="servers" className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-5 sm:px-8">
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <form action="/leaderboard#servers" method="get" role="search" className="g-glass g-field flex max-w-md flex-1 items-center gap-2">
              {query.kind && <input type="hidden" name="kind" value={query.kind} />}
              {query.grade && <input type="hidden" name="grade" value={query.grade} />}
              <input
                type="search"
                name="q"
                defaultValue={query.q}
                inputMode="search"
                placeholder="Find a server by host name"
                aria-label="Search the leaderboard by host name"
                className="flex-1 bg-transparent outline-none"
              />
              <button type="submit" className="text-[11px] uppercase tracking-[.12em] text-ink-mute hover:text-white">
                search
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] uppercase tracking-[.12em] text-ink-mute">grade</span>
              {GRADES.map((g) => {
                const on = query.grade === g
                return (
                  <Link
                    key={g}
                    href={queryHref({ kind: query.kind, q: query.q, grade: on ? undefined : g })}
                    aria-current={on ? 'true' : undefined}
                    title={on ? `Show all grades` : `Only grade ${g}`}
                    className={`g-grade g-grade-${g} ${query.grade && !on ? 'opacity-30' : ''} hover:opacity-100`}
                    style={{ width: 26, height: 26, fontSize: 13 }}
                  >
                    {g}
                  </Link>
                )
              })}
              {filterActive && (
                <Link href="/leaderboard#servers" className="ml-1 text-[11px] text-ink-mute underline underline-offset-2 hover:text-white">
                  clear
                </Link>
              )}
            </div>
          </div>

          <p className="mb-3 text-[11px] text-ink-mute tabular-nums">
            {page.total === 0
              ? 'No server matches.'
              : `Showing ${page.offset + 1} to ${page.offset + page.rows.length} of ${page.total.toLocaleString('en-US')}`}
            {filterActive && page.total > 0 ? ` (${reachable.length.toLocaleString('en-US')} in total)` : ''}
            {query.kind ? ` · ${KIND_TEXT[query.kind].label}` : ''}
            {query.grade ? ` · grade ${query.grade}` : ''}
            {query.q ? ` · "${query.q}"` : ''}
            {' · lowest score first'}
          </p>

          {page.rows.length > 0 && <LeaderboardTable rows={page.rows} offset={page.offset} />}

          {page.pages > 1 && (
            <nav aria-label="Leaderboard pages" className="mt-4 flex items-center justify-center gap-4 text-xs uppercase tracking-[.12em]">
              {page.page > 1 ? (
                <Link href={queryHref({ ...query, page: page.page - 1 })} rel="prev" className="g-glass rounded-full px-5 py-2 text-ink hover:text-white">
                  previous
                </Link>
              ) : (
                <span className="rounded-full px-5 py-2 text-ink-mute opacity-40">previous</span>
              )}
              <span className="tabular-nums text-ink-mute">
                page {page.page} of {page.pages.toLocaleString('en-US')}
              </span>
              {page.page < page.pages ? (
                <Link href={queryHref({ ...query, page: page.page + 1 })} rel="next" className="g-glass rounded-full px-5 py-2 text-ink hover:text-white">
                  next
                </Link>
              ) : (
                <span className="rounded-full px-5 py-2 text-ink-mute opacity-40">next</span>
              )}
            </nav>
          )}

          {unreachable.length > 0 && (
            <p className="mt-6 text-sm text-ink-mute">
              {unreachable.length.toLocaleString('en-US')} host(s) unreachable on {capturedDate}, not scored.
            </p>
          )}
        </section>

        <section className="relative z-10 mx-auto grid max-w-6xl gap-4 px-5 pt-14 sm:px-8 lg:grid-cols-[7fr_5fr]">
          <div className="g-glass g-tint-b p-7 text-sm">
            <h2 className="text-3xl">methodology</h2>
            <ul className="mt-4 list-disc space-y-2 pl-5 leading-relaxed text-ink-soft">
              <li>Hosts: every server in the <a href="https://registry.modelcontextprotocol.io" target="_blank" rel="noopener noreferrer" className="text-[#ffb38a] hover:text-white">official MCP Registry</a>, plus submitted entries.</li>
              <li>Two tiers per host: live metadata (public well-known OAuth documents + response headers, nothing authenticated) and static source (shallow-cloned from <code>repository.url</code> when available).</li>
              <li>Never authenticates against a third-party host. See <Link href="/about-crawler" className="text-[#ffb38a] hover:text-white">about the crawler</Link> for guard-rails and opt-out.</li>
              <li>Coverage: <strong className="text-ink">metadata</strong> live probe only · <strong className="text-ink">source</strong> repo-only · <strong className="text-ink">full</strong> both tiers · <strong className="text-ink">operator</strong> operator-verified.</li>
              <li>Verification: <strong className="text-ink">confirmed</strong> = code path seen in source · <strong className="text-ink">verified</strong> = reproduced live · <strong className="text-ink">fp</strong> = pattern match, needs manual check. Outreach only cites confirmed findings.</li>
              <li>Checks: see the <Link href="/docs" className="text-[#ffb38a] hover:text-white">docs</Link>. Grade = 100 − Σ(finding × severity weight). Full rescan weekly; API at <code>/api/leaderboard</code>.</li>
            </ul>
          </div>
          <div className="g-glass g-tint-o p-7">
            <NewsletterSignup
              source="leaderboard"
              heading="Weekly leaderboard changes, in your inbox."
              pitch="Grade movements, new findings, resolved CVEs. One Tuesday email."
              variant="inline"
            />
          </div>
        </section>

        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(itemList) }}
        />
      </main>
    </SiteShell>
  )
}
