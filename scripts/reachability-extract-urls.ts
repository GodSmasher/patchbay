#!/usr/bin/env node
// Extracts unique remoteUrls from bench/registry-index.json into a
// line-per-URL file, sorted and deduplicated by exact URL match.
//
// Usage:
//   node --experimental-strip-types scripts/reachability-extract-urls.ts \
//     --in=bench/registry-index.json \
//     --out=bench/urls-registry.txt

import { readFileSync, writeFileSync } from 'node:fs'

function parseArg(name: string): string | undefined {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`))
  return a?.slice(name.length + 3)
}

const input = parseArg('in') ?? 'bench/registry-index.json'
const output = parseArg('out') ?? 'bench/urls-registry.txt'

const raw = readFileSync(input, 'utf8')
const data = JSON.parse(raw) as { entries: Array<{ remoteUrl?: string }> }
const seen = new Set<string>()
const urls: string[] = []
for (const e of data.entries) {
  const u = (e.remoteUrl || '').trim()
  if (!u || seen.has(u)) continue
  seen.add(u)
  urls.push(u)
}
urls.sort()
writeFileSync(output, urls.join('\n') + '\n')
console.log(`${urls.length} unique URLs -> ${output}`)
