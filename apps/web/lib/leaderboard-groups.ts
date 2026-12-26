import type { LeaderboardEntry, LeaderboardGrade, LeaderboardKind } from './leaderboard-store'

/**
 * Grouping, filtering and paging for /leaderboard. Everything here runs on
 * the server: the page sends one screen of rows to the browser, not the
 * whole snapshot.
 */

export const KINDS: LeaderboardKind[] = ['open-write', 'open-read', 'auth-required']
export const GRADES: LeaderboardGrade[] = ['A', 'B', 'C', 'D', 'F']
export const PAGE_SIZE = 50

export const KIND_TEXT: Record<LeaderboardKind, { label: string; short: string; about: string }> = {
  'open-write': {
    label: 'open, with write tools',
    short: 'open · writes',
    about:
      'Anyone can read the tool list, and it names tools that change things. Whether calling them needs a key was not tested.',
  },
  'open-read': {
    label: 'open, read-only',
    short: 'open · reads',
    about: 'Anyone can read the tool list, and every tool in it looks read-only.',
  },
  'auth-required': {
    label: 'sign-in required',
    short: 'sign-in',
    about:
      'The tool list itself asks for credentials. Graded on what is public: OAuth metadata, response headers, transport.',
  },
}

/**
 * Hosts most visitors will recognise, shown first on the page when the
 * snapshot has them. Exact host match. A host that is not in the snapshot
 * is skipped, so this list can run ahead of the registry. Review it after
 * each full sweep: a wrong grade next to a known name is the most visible
 * mistake this page can make.
 */
export const FEATURED_HOSTS: string[] = [
  'mcp.linear.app',
  'mcp.notion.com',
  'api.githubcopilot.com',
  'mcp.stripe.com',
  'mcp.atlassian.com',
  'mcp.sentry.dev',
  'mcp.vercel.com',
  'mcp.asana.com',
  'mcp.zapier.com',
  'mcp.hubspot.com',
  'mcp.paypal.com',
  'mcp.squareup.com',
  'mcp.intercom.com',
  'mcp.figma.com',
  'mcp.canva.com',
  'mcp.supabase.com',
  'mcp.neon.tech',
  'docs.mcp.cloudflare.com',
  'mcp.clerk.com',
  'mcp.context7.com',
  'mcp.exa.ai',
  'mcp.firecrawl.dev',
  'learn.microsoft.com',
  'mcp.apify.com',
  'mcp.deepwiki.com',
  'huggingface.co',
  'mcp.box.com',
  'mcp.monday.com',
  'mcp.webflow.com',
  'mcp.posthog.com',
]
export const FEATURED_MAX = 12

export function kindOf(e: LeaderboardEntry): LeaderboardKind | undefined {
  return e.kind
}

/** True when the snapshot was written by a sweep that records `kind`. */
export function snapshotHasKinds(entries: LeaderboardEntry[]): boolean {
  if (entries.length === 0) return false
  let withKind = 0
  for (const e of entries) if (e.kind) withKind += 1
  return withKind / entries.length >= 0.9
}

export interface LeaderboardQuery {
  kind?: LeaderboardKind
  grade?: LeaderboardGrade
  q: string
  page: number
}

type RawParams = Record<string, string | string[] | undefined>
const first = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? '' : v ?? '')

export function parseQuery(raw: RawParams): LeaderboardQuery {
  const kind = first(raw.kind) as LeaderboardKind
  const grade = first(raw.grade).toUpperCase() as LeaderboardGrade
  const page = Number.parseInt(first(raw.page), 10)
  return {
    kind: KINDS.includes(kind) ? kind : undefined,
    grade: GRADES.includes(grade) ? grade : undefined,
    q: first(raw.q).trim().toLowerCase().slice(0, 80),
    page: Number.isFinite(page) && page > 1 ? Math.min(page, 10_000) : 1,
  }
}

export function queryHref(q: Partial<LeaderboardQuery>): string {
  const p = new URLSearchParams()
  if (q.kind) p.set('kind', q.kind)
  if (q.grade) p.set('grade', q.grade)
  if (q.q) p.set('q', q.q)
  if (q.page && q.page > 1) p.set('page', String(q.page))
  const s = p.toString()
  return s ? `/leaderboard?${s}#servers` : '/leaderboard#servers'
}

export function filterEntries(entries: LeaderboardEntry[], q: LeaderboardQuery): LeaderboardEntry[] {
  return entries.filter((e) => {
    if (q.kind && e.kind !== q.kind) return false
    if (q.grade && e.grade !== q.grade) return false
    if (q.q && !e.host.toLowerCase().includes(q.q) && !e.slug.toLowerCase().includes(q.q)) return false
    return true
  })
}

export interface Page<T> {
  rows: T[]
  page: number
  pages: number
  total: number
  offset: number
}

export function paginate<T>(items: T[], page: number, size = PAGE_SIZE): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / size))
  const p = Math.min(Math.max(1, page), pages)
  const offset = (p - 1) * size
  return { rows: items.slice(offset, offset + size), page: p, pages, total: items.length, offset }
}

export interface KindSummary {
  kind: LeaderboardKind
  total: number
  grades: Record<LeaderboardGrade, number>
}

export function summarizeKinds(entries: LeaderboardEntry[]): KindSummary[] {
  const by = new Map<LeaderboardKind, KindSummary>()
  for (const kind of KINDS) by.set(kind, { kind, total: 0, grades: { A: 0, B: 0, C: 0, D: 0, F: 0 } })
  for (const e of entries) {
    if (!e.kind) continue
    const s = by.get(e.kind)
    if (!s) continue
    s.total += 1
    s.grades[e.grade] += 1
  }
  return KINDS.map((k) => by.get(k)!)
}

export function featuredEntries(entries: LeaderboardEntry[]): LeaderboardEntry[] {
  const byHost = new Map<string, LeaderboardEntry>()
  for (const e of entries) if (!byHost.has(e.host)) byHost.set(e.host, e)
  const out: LeaderboardEntry[] = []
  for (const host of FEATURED_HOSTS) {
    const e = byHost.get(host)
    if (e) out.push(e)
    if (out.length >= FEATURED_MAX) break
  }
  return out
}
