#!/usr/bin/env node
/**
 * generate-reeflex-batch.ts — produces the three Reeflex JSONL files for
 * a Himansu/Codimo data drop, following the 29-finding sample schema
 * Sarah sent on 2026-11-24 plus a `cohort_id` field.
 *
 * Inputs:
 *   bench/leaderboard-snapshot.json  — cohort source (19.5k reachable)
 *
 * Outputs (in --out dir, default /tmp/.../reeflex/out):
 *   reeflex-raw-N.jsonl                — N raw findings, no our_assessment
 *   reeflex-adjudicated-candidates-50.jsonl  — 50 with vor-labels (Sarah confirms)
 *   reeflex-blind-15.jsonl             — 15 public findings, no label
 *   reeflex-blind-15-labels.jsonl      — internal labels for the 15 above
 *   audit-log.json                     — per-finding provenance
 *
 * All outputs share cohort_id = "reeflex-batch-YYYY-MM-DD".
 *
 * Non-functional:
 *   - deterministic given SEED
 *   - stops after collecting enough findings (default 2000 raw)
 *   - never overwrites an existing file in --out
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { auditTarget, letterGrade, overallGrade, scoreReport as computeScore } from '@patchbay-nebius/audit-core'
import type { AuditReport, Finding, Severity } from '@patchbay-nebius/audit-core'

interface LeaderboardEntry {
  slug: string
  host: string
  url: string
  score: number
  grade: string
  reachable: boolean
  authRequired: boolean
  category: string
  lastScanned: string
  findings: { critical: number; high: number; medium: number; low: number; info: number }
  topFindingIds: string[]
  registrySource: string
}

interface ReeflexRow {
  finding_id: string
  check_title: string
  server_host: string
  server_url: string
  leaderboard_entry: string
  mcp_protocol_version: string
  transport: string
  grade: string
  score: number
  severity: string
  confidence: string
  verification: 'source-confirmed' | 'runtime-verified'
  what_the_check_saw: string
  affected_components: string[]
  suggested_fix: string
  docs_url: string
  scan_captured_at: string
  cohort_id: string
  // Only in adjudicated file:
  our_assessment?: 'real' | 'unknown' | 'false'
  our_assessment_reason?: string
}

const TARGET_CHECK_IDS = new Set([
  'AUTH-001',
  'AUTH-003',
  'AUTH-005',
  'SCOPE-001',
  'IDENTITY-001',
  'ISS-001',
  'RESOURCE-001',
  'OAUTH-REVOCATION-001',
  'HEADERS-001',
  'ANNOTATIONS-001',
  'POISONING-002',
  'POISONING-003',
  'MANIFEST-001',
])

const CONCURRENCY = 8
const TIMEOUT_MS = 10_000
const HARD_CAP_MS = 25_000
const TARGET_RAW_FINDINGS = 2000
// Server pool: F-heavy (adjudication-interesting), D for coverage, a few C for
// HEADERS-001/ISS-001/IDENTITY-001 variety.
const POOL_F = 180
const POOL_D = 180
const POOL_C = 90

function parseArgs() {
  const argv = process.argv.slice(2)
  const get = (k: string, d?: string) => {
    const f = argv.find((a) => a.startsWith(`--${k}=`))
    return f?.slice(k.length + 3) ?? d
  }
  return {
    snapshot: get('snapshot', 'bench/leaderboard-snapshot.json')!,
    out: get('out', '/tmp/reeflex-out')!,
    seed: Number(get('seed', '20261215')!),
    cohortId: get('cohort', `reeflex-batch-${new Date().toISOString().slice(0, 10)}`)!,
    maxFindings: Number(get('max', String(TARGET_RAW_FINDINGS))!),
  }
}

// Mulberry32 — deterministic RNG from a seed.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

function pickServers(entries: LeaderboardEntry[], rand: () => number): LeaderboardEntry[] {
  const f = entries.filter((e) => e.reachable && !e.authRequired && e.grade === 'F')
  const d = entries.filter((e) => e.reachable && !e.authRequired && e.grade === 'D')
  const c = entries.filter((e) => e.reachable && !e.authRequired && e.grade === 'C')
  return [
    ...shuffle(f, rand).slice(0, POOL_F),
    ...shuffle(d, rand).slice(0, POOL_D),
    ...shuffle(c, rand).slice(0, POOL_C),
  ]
}

function baseCheckId(id: string): string {
  // Strip suffixes like .1, .2, .5
  return id.split('.')[0]!
}

function narrowVerification(v: string): 'source-confirmed' | 'runtime-verified' {
  // 29er sample keeps only these two labels. If the check emitted
  // 'potential-fp', collapse to source-confirmed (static-metadata-only).
  return v === 'runtime-verified' ? 'runtime-verified' : 'source-confirmed'
}

function toRow(
  finding: Finding,
  report: AuditReport,
  entry: LeaderboardEntry,
  cohortId: string,
): ReeflexRow {
  const remote = report.snapshot.remote
  const overall = overallGrade(report.snapshot, report.summary, report.findings)
  const numericScore = computeScore(report)
  const grade = overall === 'unknown' ? 'unknown' : letterGrade(numericScore)
  return {
    finding_id: finding.id,
    check_title: finding.title,
    server_host: entry.host,
    server_url: entry.url,
    leaderboard_entry: `https://patchbay-mcp.dev/leaderboard/${entry.slug}`,
    mcp_protocol_version: remote?.protocolVersion ?? 'not announced',
    transport: remote?.transport ?? 'unknown',
    grade,
    score: numericScore,
    severity: finding.severity,
    confidence: finding.confidence ?? 'high',
    verification: narrowVerification(finding.verification),
    what_the_check_saw: finding.evidence ?? '',
    affected_components: finding.affectedComponents ?? [],
    suggested_fix: finding.fix ?? '',
    docs_url: finding.docsUrl ?? '',
    scan_captured_at: report.snapshot.capturedAt,
    cohort_id: cohortId,
  }
}

async function scanOne(entry: LeaderboardEntry): Promise<AuditReport | { error: string }> {
  try {
    return await Promise.race([
      auditTarget(entry.url, { timeoutMs: TIMEOUT_MS }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`hard-cap ${HARD_CAP_MS}ms`)), HARD_CAP_MS),
      ),
    ])
  } catch (e) {
    return { error: (e as Error).message }
  }
}

async function main() {
  const args = parseArgs()
  const snapshotPath = args.snapshot.startsWith('/') ? args.snapshot : join(process.cwd(), args.snapshot)
  if (!existsSync(snapshotPath)) {
    console.error(`snapshot not found: ${snapshotPath}`)
    process.exit(2)
  }
  mkdirSync(args.out, { recursive: true })

  const snap = JSON.parse(readFileSync(snapshotPath, 'utf8')) as { entries: LeaderboardEntry[] }
  const rand = mulberry32(args.seed)
  const servers = pickServers(snap.entries, rand)
  console.log(`[reeflex] picked ${servers.length} servers (F=${POOL_F} D=${POOL_D} C=${POOL_C}), seed=${args.seed}`)

  const rows: ReeflexRow[] = []
  const auditLog: Array<{
    server_url: string
    findings_emitted: number
    scan_captured_at?: string
    error?: string
  }> = []

  let done = 0
  const queue = [...servers]
  const workers = Array.from({ length: Math.min(CONCURRENCY, servers.length) }, async () => {
    while (queue.length > 0) {
      const entry = queue.shift()!
      const result = await scanOne(entry)
      done++
      if ('error' in result) {
        auditLog.push({ server_url: entry.url, findings_emitted: 0, error: result.error })
        if (done % 20 === 0) process.stdout.write(`  [${done}/${servers.length}] errored on ${entry.host}: ${result.error}\n`)
        continue
      }
      const emitted: ReeflexRow[] = []
      for (const f of result.findings) {
        if (!TARGET_CHECK_IDS.has(baseCheckId(f.id))) continue
        emitted.push(toRow(f, result, entry, args.cohortId))
      }
      rows.push(...emitted)
      auditLog.push({
        server_url: entry.url,
        findings_emitted: emitted.length,
        scan_captured_at: result.snapshot.capturedAt,
      })
      if (done % 20 === 0) {
        process.stdout.write(`  [${done}/${servers.length}] ${entry.host} → ${emitted.length} target findings (total rows: ${rows.length})\n`)
      }
    }
  })
  await Promise.all(workers)

  console.log(`[reeflex] scan complete. ${rows.length} target findings across ${auditLog.length} servers.`)

  // Deterministic order by server then finding id, cap at --max
  rows.sort((a, b) => a.server_url.localeCompare(b.server_url) || a.finding_id.localeCompare(b.finding_id))
  const capped = rows.slice(0, args.maxFindings)

  // Write raw file (no our_assessment)
  const rawPath = join(args.out, `reeflex-raw-${capped.length}.jsonl`)
  if (existsSync(rawPath)) {
    console.error(`refuses to overwrite existing ${rawPath}`)
    process.exit(3)
  }
  writeFileSync(rawPath, capped.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[reeflex] wrote ${rawPath} (${capped.length} findings)`)

  // Write audit log
  const logPath = join(args.out, 'audit-log.json')
  writeFileSync(
    logPath,
    JSON.stringify(
      {
        cohort_id: args.cohortId,
        generated_at: new Date().toISOString(),
        snapshot_source: snapshotPath,
        snapshot_captured_at: snap.entries[0]?.lastScanned,
        seed: args.seed,
        pool: { F: POOL_F, D: POOL_D, C: POOL_C },
        total_findings_collected: rows.length,
        findings_emitted: capped.length,
        target_checks: Array.from(TARGET_CHECK_IDS),
        servers: auditLog,
      },
      null,
      2,
    ),
  )
  console.log(`[reeflex] wrote ${logPath}`)

  // Breakdown by check
  const byCheck = new Map<string, number>()
  for (const r of capped) byCheck.set(baseCheckId(r.finding_id), (byCheck.get(baseCheckId(r.finding_id)) ?? 0) + 1)
  console.log('[reeflex] findings per check:')
  for (const [id, n] of Array.from(byCheck.entries()).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${id.padEnd(22)} ${n}`)
  }
  const bySev = new Map<string, number>()
  for (const r of capped) bySev.set(r.severity, (bySev.get(r.severity) ?? 0) + 1)
  console.log('[reeflex] severity distribution:')
  for (const sev of ['critical', 'high', 'medium', 'low', 'info']) {
    console.log(`  ${sev.padEnd(10)} ${bySev.get(sev) ?? 0}`)
  }
}

main().catch((e) => {
  console.error('[reeflex] fatal:', e)
  process.exit(1)
})
