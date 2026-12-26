import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { kv } from '@vercel/kv'

/**
 * Static snapshot committed at apps/web/data/leaderboard-snapshot.json.
 * Built by scripts/build-static-leaderboard.ts from a sweep aggregate and
 * copied by apps/web/scripts/copy-bench.mjs. This is the fallback when KV
 * has not received an upload — it lets the public /leaderboard render a
 * freshly committed cohort without the upload step.
 */
const STATIC_SNAPSHOT_FILE = join(process.cwd(), 'data', 'leaderboard-snapshot.json')
let staticCache: LeaderboardSnapshot | null | undefined
function readStaticSnapshot(): LeaderboardSnapshot | null {
  if (staticCache !== undefined) return staticCache
  try {
    if (!existsSync(STATIC_SNAPSHOT_FILE)) { staticCache = null; return null }
    const raw = JSON.parse(readFileSync(STATIC_SNAPSHOT_FILE, 'utf8')) as LeaderboardSnapshot
    staticCache = raw
    return raw
  } catch (e) {
    console.error('[leaderboard-store] static snapshot read failed:', e instanceof Error ? e.message : String(e))
    staticCache = null
    return null
  }
}
function readStaticEntry(slug: string): LeaderboardEntry | null {
  const snap = readStaticSnapshot()
  if (!snap) return null
  return snap.entries.find((e) => e.slug === slug) ?? null
}

/**
 * Leaderboard store.
 *
 * One snapshot per sweep: an ordered array of entries plus meta (when the
 * sweep ran, cohort size, which source file it came from). The whole
 * snapshot lives under `patchbay:leaderboard:latest`; per-host details
 * also live under `patchbay:leaderboard:host:<slug>` so the dynamic
 * detail route can fetch a single entry without pulling the full list.
 *
 * Storage is the same three-tier fallback as report-store:
 *   1. Vercel KV when KV_REST_API_URL + KV_REST_API_TOKEN are set.
 *   2. Filesystem under <tmpdir>/patchbay-leaderboard/ in dev.
 *   3. In-memory Map as last resort.
 *
 * Writes are driven by `scripts/leaderboard-upload.ts`, which transforms a
 * raw sweep JSON into entries and POSTs them to /api/leaderboard/upload.
 * Reads happen in the SSG /leaderboard page and the /api/leaderboard JSON
 * route; both tag their revalidation on `leaderboard` so an upload can
 * trigger a cache bust via `revalidateTag('leaderboard')`.
 */

export type LeaderboardGrade = 'A' | 'B' | 'C' | 'D' | 'F'
export type LeaderboardKind = 'auth-required' | 'open-write' | 'open-read'
export type LeaderboardCategory = 'oauth-protected' | 'public-by-design' | 'internal' | 'unreachable'
export type LeaderboardScanSource =
  | 'live-metadata+source'
  | 'live-metadata'
  | 'source'
  | 'authenticated'
  | 'operator-verified'
  | 'unreachable'

export interface LeaderboardFindingCounts {
  critical: number
  high: number
  medium: number
  low: number
  info: number
}

export type LeaderboardVerification = 'source-confirmed' | 'runtime-verified' | 'potential-fp'

/**
 * Per-tier counts of findings on an entry. Added with Finding Schema v2
 * (audit-core 0.12.0). Optional so snapshots uploaded before Schema v2
 * still render — UI falls back to "verification pending next rescan".
 */
export interface LeaderboardVerificationCounts {
  'source-confirmed': number
  'runtime-verified': number
  'potential-fp': number
}

export interface LeaderboardFinding {
  id: string
  severity: keyof LeaderboardFindingCounts
  verification?: LeaderboardVerification
}

export interface LeaderboardEntry {
  slug: string
  host: string
  url: string
  score: number
  grade: LeaderboardGrade
  findings: LeaderboardFindingCounts
  /**
   * Counts after the once-per-check rule (audit-core 0.17.0): each check id
   * counted once, at its most severe finding. The score is computed from
   * these. `findings` keeps the raw counts for display. Optional so
   * snapshots from before 0.17.0 still render; they are scored from
   * `findings` as before.
   */
  scored?: LeaderboardFindingCounts
  topFindingIds: string[]
  /**
   * What the scan saw of the server's surface, written by the sweep since
   * 2026-12-26: the tool list needs credentials, or it is open and lists
   * write tools, or it is open and lists none. The leaderboard groups by
   * this. Absent on older snapshots.
   */
  kind?: LeaderboardKind
  /** Number of tools the server listed, when the list was readable. */
  toolCount?: number
  /**
   * Per-verification-tier breakdown of this entry's findings. Introduced
   * with Schema v2 so the F / D / C grade on the leaderboard card can be
   * read as "F from 3 source-confirmed criticals" vs "F from 4
   * potential-fps". Cold-mail outreach consumes this: only
   * source-confirmed findings may be cited to operators.
   */
  verificationCounts?: LeaderboardVerificationCounts
  /**
   * Full list of findings for /leaderboard/<host> so the detail page can
   * render a verification badge per row. Kept small (≤50) — the full
   * report with evidence lives behind `reportId`.
   */
  findingsDetail?: LeaderboardFinding[]
  reachable: boolean
  category: LeaderboardCategory
  lastScanned: string
  reportId?: string
  /**
   * Which tier(s) of the dual-tier crawler produced this entry's findings.
   * 'live-metadata+source' means both tiers ran; 'live-metadata' means
   * source clone was skipped or failed; 'source' means the live URL was
   * unreachable but the repo audited fine; 'authenticated' / 'operator-
   * verified' are Tier C flavours. UI shows a badge per tier.
   */
  scanSource?: LeaderboardScanSource
  /** True when the live probe hit 401/403 on tools/list. */
  authRequired?: boolean
  /** The repository.url the registry listed for this server, if any. */
  repositoryUrl?: string
  /** Which registry fed us this entry. */
  registrySource?: 'modelcontextprotocol.io' | 'manual' | 'community-submit'
  /**
   * Original MCP server name as registered (registry entries carry a
   * canonical dotted name like "ac.inference.sh/mcp" that is nicer to
   * show than the raw host).
   */
  registryName?: string
  /**
   * Coordinated-disclosure state. 'embargoed' hides the entry from the
   * public leaderboard list and the per-host page until the embargo
   * lifts (`embargoUntil` reached, or the operator asks us to publish
   * sooner). Entries with secret-level findings default to embargoed
   * on first ingest and move to 'public' after the window expires or
   * the operator claims the listing with a "resolved" state.
   */
  disclosureState?: 'public' | 'embargoed'
  /** ISO date when the embargo lifts automatically. */
  embargoUntil?: string
  /** Free-form note for the leaderboard "under disclosure" badge. */
  disclosureNote?: string
}

export interface LeaderboardSnapshot {
  capturedAt: string
  cohortSize: number
  source: string
  entries: LeaderboardEntry[]
}

const SNAPSHOT_KEY = 'patchbay:leaderboard:latest'
const HOST_PREFIX = 'patchbay:leaderboard:host:'
const TTL_SECONDS = 60 * 60 * 24 * 90

const DEV_DIR = join(tmpdir(), 'patchbay-leaderboard')
const memory: { snapshot: LeaderboardSnapshot | null; byHost: Map<string, LeaderboardEntry> } = {
  snapshot: null,
  byHost: new Map(),
}

function kvAvailable(): boolean {
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN)
}

function devFileAvailable(): boolean {
  return process.env.NODE_ENV !== 'production'
}

function ensureDir(): void {
  try { mkdirSync(DEV_DIR, { recursive: true }) } catch { /* best-effort */ }
}

function devSnapshotPath(): string {
  return join(DEV_DIR, 'snapshot.json')
}

function devHostPath(slug: string): string {
  return join(DEV_DIR, 'host-' + slug + '.json')
}

function readDevJson<T>(path: string): T | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

function writeDevJson(path: string, value: unknown): void {
  try {
    ensureDir()
    writeFileSync(path, JSON.stringify(value), 'utf8')
  } catch { /* best-effort */ }
}

export async function saveLeaderboardSnapshot(snapshot: LeaderboardSnapshot): Promise<void> {
  if (kvAvailable()) {
    await kv.set(SNAPSHOT_KEY, snapshot, { ex: TTL_SECONDS })
    for (const entry of snapshot.entries) {
      await kv.set(HOST_PREFIX + entry.slug, entry, { ex: TTL_SECONDS })
    }
    return
  }
  if (devFileAvailable()) {
    writeDevJson(devSnapshotPath(), snapshot)
    for (const entry of snapshot.entries) {
      writeDevJson(devHostPath(entry.slug), entry)
    }
    return
  }
  memory.snapshot = snapshot
  memory.byHost = new Map(snapshot.entries.map((e) => [e.slug, e]))
}

/**
 * Hand-curated operator-verified overrides. Until the category-classifier
 * check ships and auto-detects public-by-design docs/catalog servers, we
 * patch individual hosts here when an operator replies saying we scanned
 * the wrong endpoint or mis-categorized a public read-only server.
 *
 * Each override demotes the host's grade to A (score 95), zeros critical
 * / high / medium / low findings, and re-labels the category. This takes
 * effect at every snapshot read, so a public re-visit of /leaderboard sees
 * the corrected state immediately without needing a re-scan.
 */
const OPERATOR_OVERRIDES: Record<string, { category: LeaderboardCategory; reason: string }> = {
  'wave.co': { category: 'public-by-design', reason: 'public read-only docs server; prod MCP is mcp.wave.co. Operator-confirmed 2026-11-29.' },
  'simfuse.app': { category: 'public-by-design', reason: 'keyless public catalog + trip-quote interface, no account linkage. Operator-confirmed 2026-11-29.' },
  'sweeplessinseattle.com': { category: 'public-by-design', reason: 'PRM declares no authorization_servers and no bearer methods (RFC 9728 no-OAuth signal). Operator-confirmed 2026-11-30. Scanner fix in PR covering AUTH-001/003/005 ships same day.' },
}

function applyOverride(entry: LeaderboardEntry): LeaderboardEntry {
  const ov = OPERATOR_OVERRIDES[entry.host]
  if (!ov) return entry
  return {
    ...entry,
    category: ov.category,
    grade: 'A',
    score: 95,
    findings: { critical: 0, high: 0, medium: 0, low: 0, info: Math.max(1, entry.findings?.info ?? 0) },
    topFindingIds: [],
    disclosureNote: ov.reason,
  }
}

function filterPublic(snapshot: LeaderboardSnapshot | null): LeaderboardSnapshot | null {
  if (!snapshot) return null
  const now = new Date().toISOString()
  const visible = snapshot.entries
    .filter((e) => {
      if (e.disclosureState !== 'embargoed') return true
      return e.embargoUntil ? e.embargoUntil <= now : false
    })
    .map(applyOverride)
  return { ...snapshot, entries: visible, cohortSize: visible.length }
}

/**
 * Returns the public view of the snapshot — embargoed entries are
 * hidden until their embargo date passes. Pass includeEmbargoed=true
 * from the admin/report pipelines only.
 */
export async function loadLeaderboardSnapshot(includeEmbargoed = false): Promise<LeaderboardSnapshot | null> {
  if (kvAvailable()) {
    // KV read swallowed on error: a dead KV (rate-limit / outage) used to
    // crash the build via prerender failure. Build now completes with an
    // empty snapshot; runtime fetches populate normally once KV recovers.
    let snap: LeaderboardSnapshot | null = null
    try { snap = (await kv.get<LeaderboardSnapshot>(SNAPSHOT_KEY)) ?? null }
    catch (e) { console.error('[leaderboard-store] snapshot read failed:', e instanceof Error ? e.message : String(e)) }
    if (!snap) snap = readStaticSnapshot()
    return includeEmbargoed ? snap : filterPublic(snap)
  }
  if (devFileAvailable()) {
    const snap = readDevJson<LeaderboardSnapshot>(devSnapshotPath()) ?? readStaticSnapshot()
    return includeEmbargoed ? snap : filterPublic(snap)
  }
  const snap = memory.snapshot ?? readStaticSnapshot()
  return includeEmbargoed ? snap : filterPublic(snap)
}

function isPublic(entry: LeaderboardEntry | null): LeaderboardEntry | null {
  if (!entry) return null
  let e = entry
  if (OPERATOR_OVERRIDES[e.host]) e = applyOverride(e)
  if (e.disclosureState !== 'embargoed') return e
  if (e.embargoUntil && e.embargoUntil <= new Date().toISOString()) return e
  return null
}

export async function loadLeaderboardEntry(slug: string, includeEmbargoed = false): Promise<LeaderboardEntry | null> {
  if (kvAvailable()) {
    let entry: LeaderboardEntry | null = null
    try { entry = (await kv.get<LeaderboardEntry>(HOST_PREFIX + slug)) ?? null }
    catch (e) { console.error('[leaderboard-store] entry read failed:', e instanceof Error ? e.message : String(e)) }
    if (!entry) entry = readStaticEntry(slug)
    return includeEmbargoed ? entry : isPublic(entry)
  }
  if (devFileAvailable()) {
    const entry = readDevJson<LeaderboardEntry>(devHostPath(slug)) ?? readStaticEntry(slug)
    return includeEmbargoed ? entry : isPublic(entry)
  }
  const entry = memory.byHost.get(slug) ?? readStaticEntry(slug)
  return includeEmbargoed ? entry : isPublic(entry)
}

export function slugForHost(host: string): string {
  return host
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[^a-z0-9.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}
