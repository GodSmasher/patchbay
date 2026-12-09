#!/usr/bin/env node
// Merges shard JSON files from the reachability sweep into a single
// aggregate suitable for committing to bench/.
//
// Usage:
//   node --experimental-strip-types scripts/reachability-aggregate.ts \
//     --shards-dir=/tmp/shards \
//     --out=bench/reachability-sweep-YYYY-MM-DD.json

import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

function parseArg(name: string): string | undefined {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`))
  return a?.slice(name.length + 3)
}

const shardsDir = parseArg('shards-dir')
const out = parseArg('out')
if (!shardsDir || !out) {
  console.error('usage: reachability-aggregate.ts --shards-dir=<dir> --out=<file>')
  process.exit(1)
}

type Result = { url: string; status?: number; ct?: string; bytes?: number; looksMcp?: boolean; error?: string; ms: number }
type Shard = { capturedAt: string; shard?: { index: number; of: number }; totals: Record<string, number>; results: Result[] }

const files = readdirSync(shardsDir).filter((f) => f.endsWith('.json'))
console.log(`merging ${files.length} shard files from ${shardsDir}`)

const allResults: Result[] = []
let earliest = ''
for (const f of files) {
  const data = JSON.parse(readFileSync(join(shardsDir, f), 'utf8')) as Shard
  allResults.push(...data.results)
  if (!earliest || data.capturedAt < earliest) earliest = data.capturedAt
}

const totals = {
  total: allResults.length,
  live: allResults.filter((r) => !r.error && (r.status ?? 0) < 500 && r.looksMcp).length,
  not_mcp_2xx: allResults.filter((r) => !r.error && (r.status ?? 0) < 400 && !r.looksMcp).length,
  auth: allResults.filter((r) => !r.error && (r.status === 401 || r.status === 403)).length,
  servererr: allResults.filter((r) => !r.error && (r.status ?? 0) >= 500).length,
  neterr: allResults.filter((r) => r.error).length,
}

// aggregate only (no per-URL results) to keep the committed file small
const aggregate = {
  capturedAt: earliest || new Date().toISOString(),
  shardsCount: files.length,
  totals,
}

writeFileSync(out, JSON.stringify(aggregate, null, 2))
console.log(`Totals: ${JSON.stringify(totals)}`)
console.log(`Written: ${out}`)

// Also write a per-URL CSV with just URL + category for downstream use
const csvOut = out.replace(/\.json$/, '-urls.csv')
const lines = ['url,category,status,ms']
for (const r of allResults) {
  let cat = 'net_error'
  if (!r.error) {
    if ((r.status ?? 0) >= 500) cat = 'server_error'
    else if (r.status === 401 || r.status === 403) cat = 'auth_walled'
    else if (r.looksMcp) cat = 'live_mcp'
    else cat = '200_non_mcp'
  }
  lines.push([r.url, cat, r.status ?? '', r.ms].join(','))
}
writeFileSync(csvOut, lines.join('\n') + '\n')
console.log(`Per-URL CSV: ${csvOut}`)
