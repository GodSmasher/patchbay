#!/usr/bin/env node
// Lightweight MCP reachability probe. No OAuth, no tools fetch.
// Just POST initialize, 3s timeout, categorize response.
//
// Usage:
//   node --experimental-strip-types scripts/reachability-probe.ts \
//     --file=bench/urls-registry.txt \
//     --out=/tmp/reach-shard-N.json \
//     [--shard=N --shards=20]
//
// With --shard and --shards: deterministically splits the input file
// into N shards by line-index modulo. Shard 0 of 20 processes lines
// 0, 20, 40, ...; shard 1 processes 1, 21, 41, ... etc.

import { readFileSync, writeFileSync } from 'node:fs'

const TIMEOUT_MS = 3000
const CONCURRENCY = 50

function parseArg(name: string): string | undefined {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`))
  return a?.slice(name.length + 3)
}

const file = parseArg('file')
const out = parseArg('out')
const shard = parseArg('shard') ? Number(parseArg('shard')) : undefined
const shards = parseArg('shards') ? Number(parseArg('shards')) : undefined

if (!file || !out) {
  console.error('usage: reachability-probe.ts --file=<urls.txt> --out=<out.json> [--shard=N --shards=M]')
  process.exit(1)
}

const allUrls = readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
const urls = shard !== undefined && shards !== undefined
  ? allUrls.filter((_, i) => i % shards === shard)
  : allUrls

console.log(`probing ${urls.length} URLs${shard !== undefined ? ` (shard ${shard}/${shards} of ${allUrls.length})` : ''}, concurrency=${CONCURRENCY}, timeout=${TIMEOUT_MS}ms`)

const body = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'patchbay-reach', version: '0' } },
})

type Result = {
  url: string
  status?: number
  ct?: string
  bytes?: number
  looksMcp?: boolean
  error?: string
  ms: number
}

async function probe(url: string): Promise<Result> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  const t0 = Date.now()
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept': 'application/json, text/event-stream' },
      body,
      signal: ctl.signal,
      redirect: 'follow',
    })
    const text = await r.text().catch(() => '')
    clearTimeout(timer)
    const ct = r.headers.get('content-type') || ''
    const sse = ct.includes('event-stream')
    const looksMcp = /\bjsonrpc\b/.test(text.slice(0, 2000)) || /\bserverInfo\b/.test(text.slice(0, 2000)) || sse
    return { url, status: r.status, ct: ct.slice(0, 80), bytes: text.length, looksMcp, ms: Date.now() - t0 }
  } catch (e) {
    clearTimeout(timer)
    return { url, error: String((e as Error).message || e).slice(0, 80), ms: Date.now() - t0 }
  }
}

const q = [...urls]
const results: Result[] = []
let done = 0
const workers = Array.from({ length: Math.min(CONCURRENCY, urls.length) }, async () => {
  while (q.length) {
    const u = q.shift()!
    const r = await probe(u)
    results.push(r)
    done++
    if (done % 200 === 0) console.log(`  ${done}/${urls.length}`)
  }
})
await Promise.all(workers)

const live = results.filter((r) => !r.error && (r.status ?? 0) < 500 && r.looksMcp).length
const not_mcp_2xx = results.filter((r) => !r.error && (r.status ?? 0) < 400 && !r.looksMcp).length
const auth = results.filter((r) => !r.error && (r.status === 401 || r.status === 403)).length
const servererr = results.filter((r) => !r.error && (r.status ?? 0) >= 500).length
const neterr = results.filter((r) => r.error).length

console.log('\n--- SUMMARY ---')
console.log(`total:        ${results.length}`)
console.log(`live MCP:     ${live}  (${(100 * live / results.length).toFixed(1)}%)`)
console.log(`200 non-mcp:  ${not_mcp_2xx}`)
console.log(`auth-walled:  ${auth}`)
console.log(`5xx server:   ${servererr}`)
console.log(`net error:    ${neterr}`)

writeFileSync(
  out,
  JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      shard: shard !== undefined ? { index: shard, of: shards } : undefined,
      totals: { total: results.length, live, not_mcp_2xx, auth, servererr, neterr },
      results,
    },
    null,
    2,
  ),
)
console.log(`\nWritten: ${out}`)
