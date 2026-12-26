import { readFileSync, writeFileSync } from 'node:fs'
import { auditTarget, scoreReport, overallGrade } from '@patchbay-nebius/audit-core'
import type { AuditReport, Severity } from '@patchbay-nebius/audit-core'

const DEFAULT_TARGETS = [
  'https://mcp.deepwiki.com/mcp',
  'https://mcp.context7.com/mcp',
]

const DEFAULT_CONCURRENCY = 8
const TIMEOUT_MS = 8000
// Hard wall-clock cap per URL, enforced at the scheduler level in case
// auditTarget's internal timeoutMs is not honored by every probe path.
const PER_URL_HARD_CAP_MS = 45000

async function main() {
  const argv = process.argv.slice(2)
  const parseArg = (name: string) => {
    const f = argv.find((a) => a.startsWith(`--${name}=`))
    return f?.slice(name.length + 3)
  }
  const outPath = parseArg('out')
  const filePath = parseArg('file')
  const shardStr = parseArg('shard')
  const shardsStr = parseArg('shards')
  const shard = shardStr !== undefined ? Number(shardStr) : undefined
  const shards = shardsStr !== undefined ? Number(shardsStr) : undefined
  const CONCURRENCY = Math.max(1, Number(parseArg('concurrency') ?? DEFAULT_CONCURRENCY) || DEFAULT_CONCURRENCY)
  // Soft deadline: after this many minutes no new URL is started and the
  // results so far are written. Without it a shard that runs into the CI
  // job timeout is killed before it writes anything and the whole shard
  // is lost.
  const deadlineMin = Number(parseArg('deadline-min') ?? 0)
  const deadlineAt = deadlineMin > 0 ? Date.now() + deadlineMin * 60_000 : Infinity
  const urls = argv.filter((a) => !a.startsWith('--'))
  const fromFile = filePath
    ? readFileSync(filePath, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    : []
  const allTargets = [...fromFile, ...urls]
  const baseTargets = allTargets.length > 0 ? allTargets : DEFAULT_TARGETS
  const finalTargets = shard !== undefined && shards !== undefined
    ? baseTargets.filter((_, i) => i % shards === shard)
    : baseTargets

  console.log(`Scanning ${finalTargets.length} MCP server(s), concurrency=${CONCURRENCY}, timeout=${TIMEOUT_MS}ms\n`)

  const results: Array<{ url: string; report?: AuditReport; error?: string }> = []
  const queue = [...finalTargets]
  const workers = Array.from({ length: Math.min(CONCURRENCY, finalTargets.length) }, async () => {
    while (queue.length > 0) {
      if (Date.now() >= deadlineAt) break
      const url = queue.shift()!
      process.stdout.write(`  scanning ${url} ... `)
      const started = Date.now()
      try {
        const report = await Promise.race([
          auditTarget(url, { timeoutMs: TIMEOUT_MS }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error(`hard-cap ${PER_URL_HARD_CAP_MS}ms`)), PER_URL_HARD_CAP_MS),
          ),
        ])
        results.push({ url, report })
        console.log(`${report.findings.length} finding(s) in ${Date.now() - started}ms`)
      } catch (e) {
        results.push({ url, error: (e as Error).message })
        console.log(`error: ${(e as Error).message}`)
      }
    }
  })
  await Promise.all(workers)
  const notScanned = [...queue]
  if (notScanned.length > 0) {
    console.log(`\nDeadline of ${deadlineMin} min reached: ${notScanned.length} of ${finalTargets.length} URL(s) not scanned.`)
  }

  console.log('\n--- SUMMARY ---\n')
  const header = ['URL', 'reach', 'transport', 'authReq', 'tools', 'crit', 'high', 'med', 'low', 'info'].join(' | ')
  console.log(header)
  console.log('-'.repeat(header.length))

  const totals: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  let reachable = 0, authRequired = 0

  for (const r of results) {
    if (!r.report) { console.log(`${r.url} | ERROR | - | - | - | - | - | - | - | -`); continue }
    const remote = r.report.snapshot.remote
    const s = r.report.summary
    for (const sev of ['critical', 'high', 'medium', 'low', 'info'] as const) totals[sev] += s[sev]
    if (remote?.reachable) reachable++
    if (remote?.authRequired) authRequired++
    console.log([
      r.url,
      remote?.reachable ? 'y' : 'n',
      remote?.transport ?? '-',
      remote?.authRequired ? 'y' : 'n',
      remote?.tools.length ?? 0,
      s.critical, s.high, s.medium, s.low, s.info,
    ].join(' | '))
  }

  console.log('')
  console.log(`Reachable: ${reachable}/${results.length}`)
  console.log(`Auth required: ${authRequired}/${results.length}`)
  console.log(`Totals: ${totals.critical} crit, ${totals.high} high, ${totals.medium} med, ${totals.low} low, ${totals.info} info`)

  const checkCounts: Record<string, number> = {}
  for (const r of results) {
    if (!r.report) continue
    for (const f of r.report.findings) checkCounts[f.id] = (checkCounts[f.id] ?? 0) + 1
  }
  console.log('\nFinding breakdown:')
  for (const [id, n] of Object.entries(checkCounts).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${id}: ${n}`)
  }

  if (outPath) {
    const payload = {
      capturedAt: new Date().toISOString(),
      shard: shard !== undefined && shards !== undefined ? { index: shard, of: shards } : undefined,
      targets: finalTargets,
      notScanned,
      totals,
      checkCounts,
      results: results.map((r) => {
        const s = r.report?.summary
        const numericScore = s && r.report ? scoreReport(r.report) : undefined
        const grade = r.report ? overallGrade(r.report.snapshot, r.report.summary, r.report.findings) : undefined
        return {
          url: r.url,
          error: r.error,
          // score stays numeric for backwards-compat; readers that need to
          // know whether the target was reachable look at `grade` (which
          // is 'unknown' when it wasn't) or at `remote.reachable`.
          score: numericScore,
          grade,
          summary: s,
          findings: r.report?.findings.map((f) => ({ id: f.id, severity: f.severity, confidence: f.confidence, title: f.title })) ?? [],
          remote: r.report?.snapshot.remote && {
            reachable: r.report.snapshot.remote.reachable,
            transport: r.report.snapshot.remote.transport,
            authRequired: r.report.snapshot.remote.authRequired,
            toolCount: r.report.snapshot.remote.tools.length,
            tools: r.report.snapshot.remote.tools,
            effectiveEndpoint: r.report.snapshot.remote.effectiveEndpoint,
            oauthAuthServer: r.report.snapshot.remote.oauthAuthServer,
            oauthProtectedResource: r.report.snapshot.remote.oauthProtectedResource,
          },
        }
      }),
    }
    writeFileSync(outPath, JSON.stringify(payload, null, 2))
    console.log(`\nWritten: ${outPath}`)
  }
}

main().catch((e) => { console.error(e); process.exit(1) })
