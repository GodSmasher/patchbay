// Build a static leaderboard snapshot + grade-stats from the raw output of a
// full-grade sweep, so the website can render both without a KV upload.
//
// Input is either the shard files written by scripts/audit-sweep.ts
// (--shards-dir, as the full-grade-sweep workflow uploads them) or one
// combined file with a top-level `results` array (--in).
//
// Honest-numbers rule: only entries with remote.reachable === true are counted
// as graded. Earlier aggregates treated the 163 non-reachable targets that
// happened to walk through grading with Score=100 (no findings produced) as
// A+ — those are a grading bug, not a grade, and are excluded here.
//
// Output:
//   bench/full-grade-sweep-<date>-reachable.json       — full honest aggregate
//   apps/web/public/dashboard/grade-stats.json         — stat tiles
//   bench/leaderboard-snapshot.json                    — leaderboard entries
//
// Usage:
//   node --experimental-strip-types scripts/build-static-leaderboard.ts \
//     --shards-dir=/tmp/shards \
//     --top=2500
//
// --captured overrides the capture time (default: the newest capturedAt in
// the input). --date overrides the date used in the output file name
// (default: the first ten characters of the capture time).
//
// --top caps the leaderboard snapshot by lowest-score-first (worst servers
// first); all D and F entries are always included even above --top.

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hasWriteTools } from '../packages/audit-core/src/checks/tool-shapes.ts'
import { letterGrade, score as scoreFromCounts, scoredCounts } from '../packages/audit-core/src/lib/score.ts'

type Grade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F'
const GRADES: Grade[] = ['A+', 'A', 'B', 'C', 'D', 'F']

interface Finding {
  id: string
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
}

interface RawResult {
  url: string
  error?: string | null
  score?: number
  grade?: Grade | 'unknown'
  summary?: { critical: number; high: number; medium: number; low: number; info: number }
  findings: Finding[]
  remote?: {
    reachable?: boolean
    authRequired?: boolean
    toolCount?: number
    transport?: string
    tools?: Array<{ name: string }>
  }
}

interface RawCombined {
  capturedAt?: string
  results: RawResult[]
}

const argv = process.argv.slice(2)
const parseArg = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const inPath = parseArg('in')
const shardsDir = parseArg('shards-dir')
const topCap = parseArg('top') === 'all' ? Infinity : Number(parseArg('top') ?? '2500')

if (!inPath && !shardsDir) {
  console.error('usage: build-static-leaderboard.ts (--shards-dir=<dir> | --in=<combined.json>) [--captured=<iso>] [--date=<yyyy-mm-dd>] [--top=<n|all>]')
  process.exit(1)
}

// Read every result and the newest capture time from the input.
const results: RawResult[] = []
let newestCapture = ''
const inputFiles = shardsDir
  ? readdirSync(shardsDir).filter((f) => f.endsWith('.json')).sort().map((f) => join(shardsDir, f))
  : [inPath!]
if (inputFiles.length === 0) {
  console.error(`No .json files in ${shardsDir}`)
  process.exit(1)
}
for (const file of inputFiles) {
  const part = JSON.parse(readFileSync(file, 'utf8')) as RawCombined
  for (const r of part.results) results.push(r)
  if (part.capturedAt && part.capturedAt > newestCapture) newestCapture = part.capturedAt
}

const capturedAt = parseArg('captured') ?? newestCapture
if (!capturedAt) {
  console.error('The input carries no capturedAt. Pass --captured=<iso timestamp>.')
  process.exit(1)
}
const sweepDate = parseArg('date') ?? capturedAt.slice(0, 10)

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const statsOut = join(repoRoot, 'apps/web/public/dashboard/grade-stats.json')
const leaderboardOut = join(repoRoot, 'bench/leaderboard-snapshot.json')
const honestAggregateOut = join(repoRoot, `bench/full-grade-sweep-${sweepDate}-reachable.json`)

const totalTargets = results.length
const errored = results.filter((r) => r.error).length
const reachable = results.filter((r) => !r.error && r.remote?.reachable === true)
const authRequired = reachable.filter((r) => r.remote?.authRequired === true).length

const gradeDistribution: Record<Grade | 'unknown', number> = {
  'A+': 0, A: 0, B: 0, C: 0, D: 0, F: 0, unknown: 0,
}
for (const r of reachable) {
  if (r.grade && r.grade in gradeDistribution) gradeDistribution[r.grade]++
  else gradeDistribution.unknown++
}
const graded = GRADES.reduce((n, g) => n + gradeDistribution[g], 0)
const dOrF = gradeDistribution.D + gradeDistribution.F

// AUTH-001 severity breakdown. The check is tiered (critical for
// heavy-write tools, high for ambiguous-mutation tools, medium where OAuth
// is advertised but enforcement on tool calls was not tested, info for
// every documented public read-only posture), so the top-line AUTH-001 count
// in checkCounts is dominated by info-level fires on legitimate public
// servers. The HEADLINE auth-gap number is critical + high: servers
// actually exposing a mutating surface without OAuth.
let authGapCritical = 0
let authGapHigh = 0
let authGapMedium = 0
let authGapInfo = 0
for (const r of reachable) {
  for (const f of r.findings) {
    if (f.id !== 'AUTH-001') continue
    if (f.severity === 'critical') authGapCritical++
    else if (f.severity === 'high') authGapHigh++
    else if (f.severity === 'medium') authGapMedium++
    else if (f.severity === 'info') authGapInfo++
  }
}
const authGap = authGapCritical + authGapHigh

const stats = {
  capturedAt,
  cohortSize: totalTargets,
  reachable: reachable.length,
  authRequired,
  errored,
  graded,
  dOrF,
  gradeDistribution,
  // The headline number for the Dec 2026 posture: live MCP endpoints
  // that expose heavy-write tools (send_/delete_/charge_/update_/create_)
  // with no OAuth required. Every one of these graded C or below on the
  // live sweep; this is the finding a security lead can act on.
  authGap: {
    heavyWriteNoAuth: authGapCritical,
    ambiguousWriteNoAuth: authGapHigh,
    // OAuth is advertised and the tool list is public, but the sweep made
    // no anonymous tool call, so enforcement was not tested either way.
    // Not part of the auth-gap total.
    enforcementNotVerified: authGapMedium,
    publicReadOnlyInfo: authGapInfo,
    total: authGap,
  },
  note: 'Only remote.reachable=true results count as graded. Non-reachable targets that happened to receive a vacuous A+ (no findings produced because the probe never completed) are excluded — grading-bug tracked separately. authGap.heavyWriteNoAuth is the headline AUTH-001-critical count; enforcementNotVerified is AUTH-001-medium (OAuth advertised, tool list public, no anonymous tool call made, so enforcement is untested and the server is not counted as an auth gap); publicReadOnlyInfo is AUTH-001 fires that the check deliberately downgraded (ai-catalog.json / RFC 9728 PRM no-OAuth / readOnly tool annotations / auto-detected read-only catalog / platform-IAM host).',
}
mkdirSync(dirname(statsOut), { recursive: true })
writeFileSync(statsOut, JSON.stringify(stats, null, 2) + '\n', 'utf8')
console.log(`Wrote ${statsOut}`)

const honestAggregate = {
  ...stats,
  checkCounts: {} as Record<string, number>,
}
for (const r of reachable) {
  for (const f of r.findings) {
    honestAggregate.checkCounts[f.id] = (honestAggregate.checkCounts[f.id] ?? 0) + 1
  }
}
mkdirSync(dirname(honestAggregateOut), { recursive: true })
writeFileSync(honestAggregateOut, JSON.stringify(honestAggregate, null, 2) + '\n', 'utf8')
console.log(`Wrote ${honestAggregateOut}`)

// --- Leaderboard snapshot ----------------------------------------------

function slugForUrl(u: string): string {
  try {
    const parsed = new URL(u)
    const base = parsed.host + parsed.pathname
    return base.toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120)
  } catch {
    return u.toLowerCase().replace(/^https?:\/\//, '').replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120)
  }
}

function hostFromUrl(u: string): string {
  try { return new URL(u).host } catch { return u }
}

type LbGrade = 'A' | 'B' | 'C' | 'D' | 'F'
function mapGrade(g: Grade): LbGrade {
  return g === 'A+' ? 'A' : (g as LbGrade)
}

interface LeaderboardEntry {
  slug: string
  host: string
  url: string
  score: number
  grade: LbGrade
  findings: { critical: number; high: number; medium: number; low: number; info: number }
  /** Counts after the once-per-check rule; the score is computed from these. */
  scored: { critical: number; high: number; medium: number; low: number; info: number }
  topFindingIds: string[]
  /** What kind of surface the scan saw; the leaderboard groups by this. */
  kind: 'auth-required' | 'open-write' | 'open-read'
  toolCount?: number
  reachable: true
  category: 'oauth-protected' | 'public-by-design' | 'internal' | 'unreachable'
  lastScanned: string
  authRequired?: boolean
  registrySource: 'modelcontextprotocol.io'
}

const SEV_WEIGHT: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1, info: 0 }

function toEntry(r: RawResult): LeaderboardEntry {
  const host = hostFromUrl(r.url)
  const sum = r.summary ?? { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  const topFindingIds = [...r.findings]
    .sort((a, b) => (SEV_WEIGHT[b.severity] ?? 0) - (SEV_WEIGHT[a.severity] ?? 0))
    .slice(0, 5)
    .map((f) => f.id)
  // Once per check id, at its most severe finding (audit-core 0.17.0). The
  // website recomputes score and grade from `scored`, so it has to be here.
  const scored = scoredCounts(r.findings)
  const tools = r.remote?.tools ?? []
  const kind: LeaderboardEntry['kind'] = r.remote?.authRequired
    ? 'auth-required'
    : hasWriteTools(tools)
      ? 'open-write'
      : 'open-read'
  const category = r.remote?.authRequired ? 'oauth-protected' : (sum.critical + sum.high > 0 ? 'public-by-design' : 'public-by-design')
  return {
    slug: slugForUrl(r.url),
    host,
    url: r.url,
    score: scoreFromCounts(scored),
    grade: mapGrade(letterGrade(scoreFromCounts(scored))),
    findings: sum,
    scored,
    topFindingIds,
    kind,
    toolCount: r.remote?.toolCount ?? tools.length,
    reachable: true,
    category,
    lastScanned: capturedAt,
    authRequired: r.remote?.authRequired,
    registrySource: 'modelcontextprotocol.io',
  }
}

const graded_entries = reachable
  .filter((r) => r.grade && r.grade !== 'unknown' && r.summary)
  .map(toEntry)
graded_entries.sort((a, b) => a.score - b.score || b.findings.critical - a.findings.critical)

const dAndF = graded_entries.filter((e) => e.grade === 'D' || e.grade === 'F')
const rest = graded_entries.filter((e) => e.grade !== 'D' && e.grade !== 'F')
const restRoom = Number.isFinite(topCap) ? Math.max(0, topCap - dAndF.length) : rest.length
const picked = dAndF.concat(rest.slice(0, restRoom))

const seen = new Set<string>()
const dedup: LeaderboardEntry[] = []
for (const e of picked) {
  if (seen.has(e.slug)) continue
  seen.add(e.slug)
  dedup.push(e)
}

const leaderboardSnapshot = {
  capturedAt,
  cohortSize: reachable.length,
  source: `bench/full-grade-sweep-${sweepDate}.json (reachable-only honest aggregate)`,
  entries: dedup,
}
mkdirSync(dirname(leaderboardOut), { recursive: true })
writeFileSync(leaderboardOut, JSON.stringify(leaderboardSnapshot) + '\n', 'utf8')
console.log(`Wrote ${leaderboardOut} with ${dedup.length} entries (of ${graded_entries.length} graded)`)

console.log('\n--- HONEST STATS ---')
console.log(`Total:        ${totalTargets}`)
console.log(`Errored:      ${errored}`)
console.log(`Reachable:    ${reachable.length}`)
console.log(`  auth-walled:   ${authRequired}`)
console.log(`Graded:       ${graded}`)
for (const g of GRADES) console.log(`  ${g.padEnd(3)}  ${gradeDistribution[g]}`)
console.log(`D or F:       ${dOrF}`)
