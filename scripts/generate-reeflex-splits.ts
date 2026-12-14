#!/usr/bin/env node
/**
 * generate-reeflex-splits.ts — second stage.
 *
 * Reads the raw jsonl produced by generate-reeflex-batch.ts and emits:
 *   reeflex-adjudicated-50.jsonl   — 15 ISS-001 + 15 IDENTITY-001
 *                                    + 10 AUTH-001 + 10 POISONING-003
 *                                    each with our_assessment + reason
 *   reeflex-blind-15.jsonl          — 15 random findings across the 12
 *                                    checks, no our_assessment
 *   reeflex-blind-15-labels.jsonl   — our internal verdicts for the 15
 *                                    (stays with us until Himansu scores)
 *
 * Vor-label heuristic:
 *   ISS-001         → unknown (SHOULD per RFC 9207; servers often send
 *                    iss without advertising it in metadata)
 *   IDENTITY-001    → unknown (not a spec violation; many servers
 *                    intentionally skip RFC 8693 delegation)
 *   AUTH-001        → real if severity == critical (mutating tools without
 *                    auth), false if severity == info AND evidence names
 *                    "documented pattern for public data servers",
 *                    else unknown
 *   POISONING-003   → unknown (soft-imperative: cohort-level adjudication
 *                    is exactly what reeflex should answer)
 *
 * Everything Sarah sees here is a PROPOSAL; final file goes out after her
 * sign-off.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Row {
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
  verification: string
  what_the_check_saw: string
  affected_components: string[]
  suggested_fix: string
  docs_url: string
  scan_captured_at: string
  cohort_id: string
  our_assessment?: 'real' | 'unknown' | 'false'
  our_assessment_reason?: string
}

function parseArgs() {
  const argv = process.argv.slice(2)
  const get = (k: string, d?: string) => {
    const f = argv.find((a) => a.startsWith(`--${k}=`))
    return f?.slice(k.length + 3) ?? d
  }
  return {
    raw: get('raw')!,
    out: get('out', '/tmp/reeflex-out')!,
    seed: Number(get('seed', '20261215')!),
    cohortId: get('cohort', `reeflex-batch-${new Date().toISOString().slice(0, 10)}`)!,
  }
}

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

function baseCheckId(id: string): string {
  return id.split('.')[0]!
}

function proposeLabel(r: Row): { assessment: 'real' | 'unknown' | 'false'; reason: string } {
  const id = baseCheckId(r.finding_id)
  if (id === 'ISS-001') {
    return {
      assessment: 'unknown',
      reason:
        'ISS-001 is SHOULD per RFC 9207; servers often send iss without advertising it in metadata. Needs adjudication.',
    }
  }
  if (id === 'IDENTITY-001') {
    return {
      assessment: 'unknown',
      reason:
        'IDENTITY-001 is not a spec violation; many MCP servers intentionally skip RFC 8693 token exchange when agent identity is enough for their trust model.',
    }
  }
  if (id === 'AUTH-001') {
    if (r.severity === 'critical') {
      return {
        assessment: 'real',
        reason:
          'runtime-verified by live probe at scan time; mutating tools listed without credentials.',
      }
    }
    if (r.severity === 'info' && /documented pattern for public data servers/i.test(r.what_the_check_saw)) {
      return {
        assessment: 'false',
        reason: 'patchbay evidence itself notes the server pattern is a documented/accepted public case.',
      }
    }
    return {
      assessment: 'unknown',
      reason:
        'read-only tool surface without auth is an accepted pattern on some servers; cohort-level adjudication needed.',
    }
  }
  if (id === 'POISONING-003') {
    return {
      assessment: 'unknown',
      reason:
        'POISONING-003 fires on soft-imperative shaping (descriptive text that could read as injection). Grenzfall between legitimate tool description and prompt injection; exactly the cohort-level question reeflex should answer.',
    }
  }
  return {
    assessment: 'unknown',
    reason: 'no built-in heuristic; needs human adjudication.',
  }
}

function pickN<T>(arr: T[], n: number, rand: () => number): T[] {
  return shuffle(arr, rand).slice(0, n)
}

function main() {
  const args = parseArgs()
  if (!args.raw || !existsSync(args.raw)) {
    console.error('missing --raw=<path to raw jsonl>')
    process.exit(2)
  }
  mkdirSync(args.out, { recursive: true })

  const rows: Row[] = readFileSync(args.raw, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Row)
  console.log(`[splits] loaded ${rows.length} rows from ${args.raw}`)

  const rand = mulberry32(args.seed)

  // Adjudicated split
  const buckets = {
    'ISS-001': rows.filter((r) => baseCheckId(r.finding_id) === 'ISS-001'),
    'IDENTITY-001': rows.filter((r) => baseCheckId(r.finding_id) === 'IDENTITY-001'),
    'AUTH-001': rows.filter((r) => baseCheckId(r.finding_id) === 'AUTH-001'),
    'POISONING-003': rows.filter((r) => baseCheckId(r.finding_id) === 'POISONING-003'),
  }
  console.log('[splits] bucket sizes:')
  for (const [k, v] of Object.entries(buckets)) console.log(`  ${k.padEnd(15)} ${v.length}`)

  const adjSizes: Record<string, number> = {
    'ISS-001': 15,
    'IDENTITY-001': 15,
    'AUTH-001': 10,
    'POISONING-003': 10,
  }
  const adjRows: Row[] = []
  for (const [k, n] of Object.entries(adjSizes)) {
    const pool = buckets[k as keyof typeof buckets]
    if (pool.length < n) {
      console.warn(`[splits] WARN ${k}: pool has ${pool.length}, requested ${n} — taking all`)
    }
    for (const r of pickN(pool, n, rand)) {
      const label = proposeLabel(r)
      adjRows.push({ ...r, our_assessment: label.assessment, our_assessment_reason: label.reason })
    }
  }

  const adjPath = join(args.out, 'reeflex-adjudicated-50.jsonl')
  writeFileSync(adjPath, adjRows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[splits] wrote ${adjPath} (${adjRows.length} findings)`)

  // Blind split: 15 random across the 12 target checks (not the ones
  // already in adjudicated, to keep Himansu honest about calibration).
  const adjKey = new Set(adjRows.map((r) => `${r.finding_id}|${r.server_url}`))
  const remaining = rows.filter((r) => !adjKey.has(`${r.finding_id}|${r.server_url}`))
  const blindPool = shuffle(remaining, rand)

  // Spread by check: at most 2 per check to keep it diverse
  const perCheckCap = 2
  const perCheck = new Map<string, number>()
  const blind: Row[] = []
  for (const r of blindPool) {
    const c = baseCheckId(r.finding_id)
    const n = perCheck.get(c) ?? 0
    if (n >= perCheckCap) continue
    perCheck.set(c, n + 1)
    blind.push(r)
    if (blind.length === 15) break
  }
  // If still under 15, relax the cap
  if (blind.length < 15) {
    for (const r of blindPool) {
      if (blind.some((b) => b.finding_id === r.finding_id && b.server_url === r.server_url)) continue
      blind.push(r)
      if (blind.length === 15) break
    }
  }

  const blindPath = join(args.out, 'reeflex-blind-15.jsonl')
  writeFileSync(blindPath, blind.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[splits] wrote ${blindPath} (${blind.length} findings, no our_assessment)`)

  // Internal labels for the 15 blind
  const labelsPath = join(args.out, 'reeflex-blind-15-labels.jsonl')
  const labelsRows = blind.map((r) => {
    const label = proposeLabel(r)
    return {
      finding_id: r.finding_id,
      server_url: r.server_url,
      our_assessment: label.assessment,
      our_assessment_reason: label.reason,
      cohort_id: r.cohort_id,
    }
  })
  writeFileSync(labelsPath, labelsRows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[splits] wrote ${labelsPath} (${labelsRows.length} internal labels — DO NOT SEND)`)

  // Assessment distribution for raw assessment pre-labels
  const distAdj = new Map<string, number>()
  for (const r of adjRows) distAdj.set(r.our_assessment!, (distAdj.get(r.our_assessment!) ?? 0) + 1)
  console.log('[splits] adjudicated assessment distribution (proposed):')
  for (const [k, v] of Array.from(distAdj.entries()).sort()) console.log(`  ${k.padEnd(10)} ${v}`)

  const distBlind = new Map<string, number>()
  for (const r of labelsRows) distBlind.set(r.our_assessment, (distBlind.get(r.our_assessment) ?? 0) + 1)
  console.log('[splits] blind labels distribution (internal):')
  for (const [k, v] of Array.from(distBlind.entries()).sort()) console.log(`  ${k.padEnd(10)} ${v}`)
}

main()
