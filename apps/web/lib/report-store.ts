import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { kv } from '@vercel/kv'

/**
 * Report store for shareable scan URLs.
 *
 * Writes: `POST /api/report` stores an AuditReport JSON blob and returns
 * a short id. The id is derived from a hash of the report body so two
 * identical reports deduplicate (useful when a CI run re-publishes the
 * same scan, we don't want a thousand duplicate ids).
 *
 * Reads: `/report/[id]` fetches the JSON and renders it.
 *
 * Badge lookup: when OUR scan route stores a report, we also write a
 * "latest-by-target" pointer so `/api/badge/<target>` can resolve the
 * current score for that URL without the caller knowing the report id.
 *
 * Provenance: every entry carries `source`. `scan` means the scan ran on
 * this server (`/api/scan`). `cli` means somebody posted the JSON to
 * `/api/report`; that body is whatever the caller sent, so it gets a page
 * under its id and nothing else. Only `scan` entries move the pointer and
 * only `scan` entries are graded on a badge. Entries stored before the
 * field existed have no source and are treated like `cli`.
 *
 * Storage:
 *  1. Vercel KV (Upstash Redis) when KV_REST_API_URL and KV_REST_API_TOKEN
 *     are set in env. This is production.
 *  2. Filesystem under `<tmpdir>/patchbay-reports/` when NODE_ENV is
 *     development and KV is not configured. Lets `/report/[id]` see the
 *     JSON that `/api/scan` wrote across Next.js dev worker processes
 *     (in-memory Maps are per-worker).
 *  3. In-memory Map as a last-resort fallback for any other environment
 *     (survives a single request only).
 */

export interface StoredReport {
  id: string
  target: string
  summary: Record<string, number>
  storedAt: string
  body: unknown
  /** Who produced the body. See the provenance note above. */
  source?: ReportSource
}

export type ReportSource = 'scan' | 'cli'

const REPORT_PREFIX = 'patchbay:report:'
// The pointer got a new prefix together with `source`: pointers under the
// old `patchbay:latest:` prefix could be set by anyone through
// `/api/report` and are no longer read.
const LATEST_PREFIX = 'patchbay:latest-scan:'
const TTL_SECONDS = 60 * 60 * 24 * 90 // 90 days

const memory = new Map<string, StoredReport>()
const memoryLatest = new Map<string, string>()

function kvAvailable(): boolean {
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN)
}

const DEV_DIR = join(tmpdir(), 'patchbay-reports')

function devFileAvailable(): boolean {
  return process.env.NODE_ENV === 'development'
}

function ensureDevDir(): void {
  try { mkdirSync(DEV_DIR, { recursive: true }) } catch { /* best-effort */ }
}

function devReportPath(id: string): string {
  return join(DEV_DIR, 'r-' + id + '.json')
}

function devLatestPath(key: string): string {
  return join(DEV_DIR, 'l-' + key + '.json')
}

function devReadJson<T>(path: string): T | null {
  try {
    if (!existsSync(path)) return null
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return null
  }
}

function devWriteJson(path: string, value: unknown): void {
  try {
    ensureDevDir()
    writeFileSync(path, JSON.stringify(value), 'utf8')
  } catch { /* best-effort */ }
}

export function shortId(body: unknown): string {
  const json = typeof body === 'string' ? body : JSON.stringify(body)
  return createHash('sha256').update(json).digest('base64url').slice(0, 10)
}

export function targetKey(target: string): string {
  // Normalise so https://x.test/mcp and X.TEST/MCP collide. Drop trailing /.
  const lower = target.toLowerCase().replace(/\/+$/, '')
  return createHash('sha256').update(lower).digest('base64url').slice(0, 16)
}

export async function saveReport(entry: StoredReport): Promise<void> {
  const fromScan = entry.source === 'scan'
  // The id is a hash of the body. A posted report with the same body as a
  // report from our own scan must not take over that entry and strip its
  // provenance.
  if (!fromScan) {
    const existing = await loadReport(entry.id)
    if (existing?.source === 'scan') return
  }
  if (kvAvailable()) {
    await kv.set(REPORT_PREFIX + entry.id, entry, { ex: TTL_SECONDS })
    if (fromScan) await kv.set(LATEST_PREFIX + targetKey(entry.target), entry.id, { ex: TTL_SECONDS })
    return
  }
  if (devFileAvailable()) {
    devWriteJson(devReportPath(entry.id), entry)
    if (fromScan) devWriteJson(devLatestPath(targetKey(entry.target)), { id: entry.id })
    return
  }
  memory.set(entry.id, entry)
  if (fromScan) memoryLatest.set(targetKey(entry.target), entry.id)
}

export async function loadReport(id: string): Promise<StoredReport | null> {
  if (kvAvailable()) {
    const out = await kv.get<StoredReport>(REPORT_PREFIX + id)
    return out ?? null
  }
  if (devFileAvailable()) {
    return devReadJson<StoredReport>(devReportPath(id))
  }
  return memory.get(id) ?? null
}

/** Latest report for a target that came from a scan on this server. */
export async function loadLatestForTarget(target: string): Promise<StoredReport | null> {
  const key = targetKey(target)
  let id: string | null = null
  if (kvAvailable()) {
    id = await kv.get<string>(LATEST_PREFIX + key)
  } else if (devFileAvailable()) {
    id = devReadJson<{ id: string }>(devLatestPath(key))?.id ?? null
  } else {
    id = memoryLatest.get(key) ?? null
  }
  if (!id) return null
  const entry = await loadReport(id)
  return entry?.source === 'scan' ? entry : null
}

/** A report by id, only when it came from a scan on this server. */
export async function loadScanReport(id: string): Promise<StoredReport | null> {
  const entry = await loadReport(id)
  return entry?.source === 'scan' ? entry : null
}
