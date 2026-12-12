// Aggregate shard outputs from audit-sweep.ts into:
//   bench/full-grade-sweep-<DATE>.json      — grade distribution + check counts + top-10 F worst
//   bench/full-grade-sweep-<DATE>-urls.csv  — per-URL: url, grade, score, crit, high, med, low, info, tools, authReq
//
// Usage:
//   node --experimental-strip-types scripts/grade-sweep-aggregate.ts \
//     --shards-dir=/tmp/shards \
//     --out=bench/full-grade-sweep-<DATE>.json

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Grade = 'A+' | 'A' | 'B' | 'C' | 'D' | 'F'
const GRADES: Grade[] = ['A+', 'A', 'B', 'C', 'D', 'F']

interface ShardResult {
  url: string
  error?: string
  score?: number
  grade?: Grade
  summary?: { critical: number; high: number; medium: number; low: number; info: number }
  findings: Array<{ id: string; severity: string }>
  remote?: { reachable?: boolean; authRequired?: boolean; toolCount?: number; transport?: string }
}

interface ShardFile {
  capturedAt: string
  shard?: { index: number; of: number }
  totals: Record<string, number>
  checkCounts: Record<string, number>
  results: ShardResult[]
}

const argv = process.argv.slice(2)
const parseArg = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const shardsDir = parseArg('shards-dir')
const outPath = parseArg('out')

if (!shardsDir || !outPath) {
  console.error('usage: grade-sweep-aggregate.ts --shards-dir=<dir> --out=<out.json>')
  process.exit(1)
}

const files = readdirSync(shardsDir).filter((f) => f.endsWith('.json')).sort()
console.log(`Aggregating ${files.length} shards from ${shardsDir}`)

const allResults: ShardResult[] = []
const totalChecks: Record<string, number> = {}
let capturedAt = ''

for (const f of files) {
  const shard = JSON.parse(readFileSync(join(shardsDir, f), 'utf8')) as ShardFile
  allResults.push(...shard.results)
  for (const [id, n] of Object.entries(shard.checkCounts)) {
    totalChecks[id] = (totalChecks[id] ?? 0) + n
  }
  if (!capturedAt || shard.capturedAt > capturedAt) capturedAt = shard.capturedAt
}

// Grade distribution
const grades: Record<Grade | 'unknown', number> = { 'A+': 0, A: 0, B: 0, C: 0, D: 0, F: 0, unknown: 0 }
let reachable = 0, authRequired = 0, errored = 0

for (const r of allResults) {
  if (r.error) { errored++; continue }
  if (r.remote?.reachable) reachable++
  if (r.remote?.authRequired) authRequired++
  if (r.grade) grades[r.grade]++
  else grades.unknown++
}

// Worst F targets (lowest score, most criticals)
const graded = allResults.filter((r) => r.grade && r.summary)
graded.sort((a, b) => {
  const sa = a.score ?? 100
  const sb = b.score ?? 100
  if (sa !== sb) return sa - sb
  return (b.summary!.critical - a.summary!.critical)
})
const topF = graded.filter((r) => r.grade === 'F').slice(0, 50).map((r) => ({
  url: r.url,
  score: r.score,
  grade: r.grade,
  summary: r.summary,
  tools: r.remote?.toolCount ?? 0,
  authRequired: r.remote?.authRequired ?? false,
  findings: r.findings.map((f) => f.id),
}))

const aggregate = {
  capturedAt,
  totalTargets: allResults.length,
  reachable,
  authRequired,
  errored,
  gradeDistribution: grades,
  checkCounts: totalChecks,
  topFWorst: topF,
}

writeFileSync(outPath, JSON.stringify(aggregate, null, 2))
console.log(`Written aggregate: ${outPath}`)

// CSV
const csvPath = outPath.replace(/\.json$/, '-urls.csv')
const header = 'url,grade,score,critical,high,medium,low,info,tools,authRequired,transport'
const rows = allResults.map((r) => {
  const s = r.summary ?? { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  return [
    r.url,
    r.grade ?? (r.error ? 'ERROR' : 'UNKNOWN'),
    r.score ?? '',
    s.critical, s.high, s.medium, s.low, s.info,
    r.remote?.toolCount ?? '',
    r.remote?.authRequired ? 'y' : 'n',
    r.remote?.transport ?? '',
  ].join(',')
})
writeFileSync(csvPath, [header, ...rows].join('\n') + '\n')
console.log(`Written CSV: ${csvPath}`)

// Summary
console.log('\n--- GRADE DISTRIBUTION ---')
for (const g of GRADES) console.log(`  ${g.padEnd(3)}: ${grades[g]}`)
console.log(`  unknown: ${grades.unknown}`)
console.log(`\nTotal: ${allResults.length} (reachable ${reachable}, auth ${authRequired}, error ${errored})`)
