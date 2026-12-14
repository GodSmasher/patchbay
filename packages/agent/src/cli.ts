#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { loadConfig, missingLiveKeys } from './config'
import { pushToGitHub } from './github-push'
import { startResearch, startRun, startVerify } from './index'
import type { GeneratedFile, RunEvent } from './types'

const HELP = `patchbay – describe an integration, get a tested TypeScript connector.

Usage:
  patchbay build   [--record] "<one-sentence integration>"
  patchbay research           "<one-sentence integration>"
  patchbay verify  [--watch] <directory>
  patchbay scan    <directory> [--build-top=<n>] [--json]
  patchbay audit   <url|directory|--stdio "<cmd>"> [--json] [--sarif] [--pr-draft] [--out=<path>] [--publish] [--auth=<token>] [--auth-header="<Name>: <value>"] [--probe-audience=<token>] [--probe-dcr-loopback] [--trust] [--ci] [--fail-on=<severity>] [--no-cta]
  patchbay audit-oauth <url> [--client-id=<id>] [--scope=<s>] [--timeout=<seconds>] [--no-open] [--verbose] [plus any "patchbay audit" flag]
  patchbay add     <run-dir> [--target=<dir>]
  patchbay push    <run-dir> --repo=owner/name [--path=connectors/<name>] [--branch=<branch>] [--dry-run]
  patchbay help

Commands:
  build        Full pipeline: plan → research → generate → verify (with repair). Default if you pass a prompt.
  research     Plan + API research only. Prints the spec, no code.
  verify       Type-check and vitest an existing connector folder (needs src/connector.ts + tests).
  scan         Walk a repo and report integration opportunities patchbay could build.
  audit        Scan an MCP server URL, --stdio command, or local directory for OAuth / security gaps.
  audit-oauth  Browser-based OAuth login first, then audit. Handles DCR + PKCE + loopback redirect for you.
  add          Drop a recorded run's connector files into another project.
  push         Open a pull request on a GitHub repo with the generated files.
  help         Show this message.

Flags:
  --record     build only. Writes runs/<timestamp>/ with generated files and the event log.
  --lang=ts|py build/research only. Target language. Default ts (TypeScript+vitest); py writes
               Python 3.12 + pytest. Also settable via PATCHBAY_LANG=python.
  --watch      verify only. Re-runs the sandbox verify whenever a source file in <directory> changes.
               verify auto-detects the language from the directory (src/connector.ts → TypeScript,
               connector.py → Python). Pass --lang= to override if both are present.
  --build-top  scan only. After reporting, build the top-N opportunities (full pipeline each).
               Combine with --lang=python to build the top-N in Python.
  --json       scan only. Emit the raw opportunity list as JSON instead of the formatted report.
  --target     add only. Where to drop the files, defaults to ./connectors/<run-name>.
  --repo       push only. owner/name of the target GitHub repo.
  --path       push only. Where to drop the files inside the repo, defaults to connectors/<run-name>.
  --branch     push only. Branch name to create, defaults to patchbay/<run-name>.
  --dry-run    push only. Print the plan without hitting the GitHub API.

Environment:
  NEBIUS_API_KEY, NEBIUS_AI_PROJECT, TAVILY_API_KEY  – required for live runs.
  PATCHBAY_MOCK=false                                – enable live mode (default is replay).
  PATCHBAY_RUNNER=local|nebius                       – default nebius (isolated sandbox).
  PATCHBAY_MAX_ATTEMPTS=<n>                          – repair attempts, default 3.
`

async function main() {
  const argv = process.argv.slice(2)
  const first = argv[0]

  if (!first || first === 'help' || first === '--help' || first === '-h') {
    console.log(HELP)
    return
  }

  // Reviewer bug #3 (second review, agent-CLI): `patchbay --version` used
  // to fall through to `build` with the prompt "--version" and burn tokens.
  // Catch it explicitly.
  if (first === '--version' || first === '-v' || first === 'version') {
    const require = (await import('node:module')).createRequire(import.meta.url)
    const pkg = require('../package.json') as { version: string }
    console.log(`patchbay ${pkg.version}`)
    return
  }

  // Backwards-compat: bare prompt = build
  const known = new Set(['build', 'research', 'verify'])
  const cmd = known.has(first) ? first : 'build'
  const rest = known.has(first) ? argv.slice(1) : argv

  if (first === 'add') return add(argv.slice(1))
  if (first === 'push') return push(argv.slice(1))
  if (first === 'scan') return scan(argv.slice(1))
  if (first === 'audit') return audit(argv.slice(1))
  if (first === 'audit-oauth') return auditOauth(argv.slice(1))

  switch (cmd) {
    case 'build':
      return build(rest)
    case 'research':
      return research(rest)
    case 'verify':
      return verify(rest)
  }
}

async function scan(args: string[]) {
  const positional = args.filter((a) => !a.startsWith('--'))
  const langFlag = flagValue(args, '--lang')
  let dir = positional[0] ? resolve(positional[0]) : process.cwd()
  // Accept GitHub URLs: shallow-clone into a tmp dir so judges can scan a
  // random repo without cloning it themselves.
  const first = positional[0] ?? ''
  if (/^https?:\/\/github\.com\//i.test(first) || /^git@github\.com:/i.test(first)) {
    const { tmpdir } = await import('node:os')
    const { execFileSync } = await import('node:child_process')
    const target = join(tmpdir(), `patchbay-scan-${Date.now()}`)
    console.log(`cloning ${first} → ${target} (shallow)…`)
    execFileSync('git', ['clone', '--depth=1', '--', first, target], { stdio: 'inherit' })
    dir = target
  }
  if (!existsSync(dir)) return usageError(`No such directory: ${dir}`)
  const asJson = args.includes('--json')
  const buildTopArg = args.find((a) => a.startsWith('--build-top='))
  const buildTop = buildTopArg ? Math.max(0, Number(buildTopArg.slice('--build-top='.length))) : 0

  const { scanRepo, formatReport } = await import('./scanner')
  const opportunities = scanRepo(dir)
  const showAll = args.includes('--all')
  if (asJson) {
    console.log(JSON.stringify(opportunities, null, 2))
  } else {
    console.log(formatReport(opportunities, dir, showAll ? opportunities.length : undefined))
  }

  if (buildTop > 0 && opportunities.length) {
    const top = opportunities.slice(0, buildTop)
    const langLabel = langFlag ? ` as ${/^py/i.test(langFlag) ? 'Python' : 'TypeScript'}` : ''
    console.log(`\nBuilding top ${top.length} opportunit${top.length === 1 ? 'y' : 'ies'}${langLabel}…\n`)
    for (const [i, op] of top.entries()) {
      console.log(`\n──── (${i + 1}/${top.length}) ${op.file}:${op.line} ────`)
      // Pass --lang through to the inner build; it comes from this scan's --lang flag.
      await build(langFlag ? ['--record', `--lang=${langFlag}`, op.prompt] : ['--record', op.prompt])
    }
  }
}

/**
 * Copy the files from a recorded run (`runs/<timestamp>/`) into a target
 * project. Default target is ./connectors/<run-basename>, so repeated adds
 * don't overwrite each other.
 */
async function add(args: string[]) {
  const positional = args.filter((a) => !a.startsWith('--'))
  const flag = args.find((a) => a.startsWith('--target='))
  const runDir = positional[0] ? resolve(positional[0]) : ''
  if (!runDir) return usageError('add needs a run directory (e.g. runs/<timestamp>)')
  if (!existsSync(runDir)) return usageError(`No such directory: ${runDir}`)
  // TS runs ship src/connector.ts + src/connector.test.ts + src/fixtures.ts + README.md at the top.
  // Python runs ship connector.py + test_connector.py + fixtures.py + README.md at the top (no src/).
  const tsConnector = join(runDir, 'src', 'connector.ts')
  const pyConnector = join(runDir, 'connector.py')
  const kind: 'ts' | 'py' = existsSync(pyConnector) ? 'py' : existsSync(tsConnector) ? 'ts' : (() => { usageError(`${runDir} does not look like a patchbay run (no src/connector.ts and no connector.py)`); throw new Error('unreachable') })()
  const target = flag ? resolve(flag.slice('--target='.length)) : resolve(process.cwd(), 'connectors', basename(runDir))
  if (existsSync(target)) {
    console.error(`Refusing to overwrite ${target}. Pass --target=<fresh-dir> or move the existing folder out of the way.`)
    process.exit(1)
  }
  mkdirSync(target, { recursive: true })
  let copiedList: string[] = []
  if (kind === 'ts') {
    const srcDir = join(runDir, 'src')
    cpSync(srcDir, join(target, 'src'), { recursive: true })
    copiedList = readdirSync(join(target, 'src')).map((f) => `src/${f}`)
  } else {
    // Python files live at the run-dir root alongside README.md.
    for (const name of ['connector.py', 'test_connector.py', 'fixtures.py']) {
      const abs = join(runDir, name)
      if (existsSync(abs)) {
        cpSync(abs, join(target, name))
        copiedList.push(name)
      }
    }
  }
  const readme = join(runDir, 'README.md')
  if (existsSync(readme)) cpSync(readme, join(target, 'README.md'))
  const totalCopied = copiedList.length + (existsSync(readme) ? 1 : 0)
  console.log(`✔ Copied ${totalCopied} ${kind === 'py' ? 'Python' : 'TypeScript'} files to ${target}`)
  for (const name of copiedList) console.log(`  ${name}`)
  if (existsSync(readme)) console.log('  README.md')
  console.log(`\nTests should already pass unchanged — the connector is self-contained and uses an injected ${kind === 'py' ? 'async transport' : 'fetch'}.`)
  if (kind === 'py') {
    console.log(`Make sure pytest + pytest-asyncio are available where you run the tests (or wire them into your existing suite).`)
  } else {
    console.log(`Add vitest and typescript as dev deps where you'll run them, or wire this into your existing suite.`)
  }
}

async function build(args: string[]) {
  const record = args.includes('--record')
  const langFlag = flagValue(args, '--lang')
  const prompt = args.filter((a) => a !== '--record' && !a.startsWith('--lang')).join(' ').trim()
  if (!prompt) return usageError('build needs a prompt')

  const config = loadConfig(withLangEnv(process.env, langFlag))
  const missing = missingLiveKeys(config)
  if (config.mock || missing.length) {
    console.log(`Replay mode (${config.mock ? 'PATCHBAY_MOCK is not "false"' : `missing ${missing.join(', ')}`})`)
  }

  const events: RunEvent[] = []
  for await (const event of startRun(prompt, config)) {
    events.push(event)
    printEvent(event)
  }

  if (record) {
    const dir = join(process.cwd(), 'runs', new Date().toISOString().replace(/[:.]/g, '-'))
    const result = events.find((e) => e.type === 'result')
    for (const file of result?.type === 'result' ? result.files : []) {
      mkdirSync(dirname(join(dir, file.path)), { recursive: true })
      writeFileSync(join(dir, file.path), file.content)
    }
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'run.json'), JSON.stringify({ prompt, origin: 'live', events }, null, 2))
    console.log(`\nRecorded to ${dir}`)
  }
}

async function research(args: string[]) {
  const langFlag = flagValue(args, '--lang')
  const prompt = args.filter((a) => !a.startsWith('--lang')).join(' ').trim()
  if (!prompt) return usageError('research needs a prompt')
  const config = loadConfig(withLangEnv(process.env, langFlag))
  const missing = missingLiveKeys(config)
  if (config.mock || missing.length) {
    console.log(`Replay mode (${config.mock ? 'PATCHBAY_MOCK is not "false"' : `missing ${missing.join(', ')}`}) – returning cached research`)
  }
  for await (const event of startResearch(prompt, config)) {
    printEvent(event)
    if (event.type === 'spec') {
      console.log('\nSpec:')
      console.log(JSON.stringify(event.spec, null, 2))
    }
  }
}

async function verify(args: string[]) {
  const watchMode = args.includes('--watch')
  const langFlag = flagValue(args, '--lang')
  const positional = args.filter((a) => !a.startsWith('--'))
  const dir = positional[0] ? resolve(positional[0]) : ''
  if (!dir) return usageError('verify needs a directory')
  const dirFiles = collectFiles(dir)
  const hasTs = dirFiles.some((f) => f.path === 'src/connector.ts')
  const hasPy = dirFiles.some((f) => f.path === 'connector.py')
  if (!hasTs && !hasPy) {
    return usageError(`No connector found under ${dir} (expected src/connector.ts for TypeScript or connector.py for Python)`)
  }
  // Auto-detect: a Python connector.py beats the TS fallback.
  // Explicit --lang overrides detection in case someone has both.
  const detectedLang = hasPy && !hasTs ? 'py' : hasPy && hasTs ? undefined : 'ts'
  const effectiveLangFlag = langFlag ?? detectedLang
  if (!effectiveLangFlag) {
    return usageError(`${dir} contains both src/connector.ts and connector.py; pass --lang=ts or --lang=py to pick one`)
  }
  const config = loadConfig(withLangEnv(process.env, effectiveLangFlag))
  const missing = missingLiveKeys(config)
  if (config.mock || missing.length) {
    console.error(`verify needs live keys. Set PATCHBAY_MOCK=false and provide ${missing.join(', ') || 'the missing env vars'}.`)
    process.exit(1)
  }

  const runOnce = async () => {
    const files = collectFiles(dir)
    console.log(`\nVerifying ${files.length} files from ${dir}`)
    for await (const event of startVerify(files, config)) printEvent(event)
  }

  await runOnce()
  if (!watchMode) return

  console.log(`\nWatching ${dir} for .ts changes. Ctrl+C to exit.`)
  let running = false
  let rerun = false
  // Native fs.watch is good enough: debounced to avoid thrashing when an editor
  // saves multiple files in quick succession.
  let pending: NodeJS.Timeout | null = null
  const trigger = () => {
    if (pending) clearTimeout(pending)
    pending = setTimeout(async () => {
      pending = null
      if (running) { rerun = true; return }
      running = true
      try { await runOnce() } finally {
        running = false
        if (rerun) { rerun = false; trigger() }
      }
    }, 400)
  }
  watch(dir, { recursive: true }, (_, filename) => {
    if (filename && (filename.endsWith('.ts') || filename.endsWith('.json'))) trigger()
  })
  await new Promise(() => {}) // keep the process alive
}

async function push(args: string[]) {
  const positional = args.filter((a) => !a.startsWith('--'))
  const runDir = positional[0] ? resolve(positional[0]) : ''
  if (!runDir) return usageError('push needs a run directory')
  const repo = flagValue(args, '--repo')
  if (!repo) return usageError('push needs --repo=owner/name')
  const target = flagValue(args, '--path') ?? `connectors/${basename(runDir)}`
  const branch = flagValue(args, '--branch')
  const dryRun = args.includes('--dry-run')
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (!token && !dryRun) {
    return usageError('push needs GH_TOKEN (or GITHUB_TOKEN) in the environment, with repo scope on the target.')
  }
  try {
    const result = await pushToGitHub({
      runDir, repo, token: token ?? '', targetPath: target,
      ...(branch ? { branch } : {}),
      dryRun,
    })
    console.log(dryRun ? '✔ Dry run:' : '✔ Opened pull request:')
    console.log(`  URL:    ${result.prUrl}`)
    console.log(`  branch: ${result.branch} (base: ${result.base})`)
    console.log(`  files:  ${result.files.length} under ${target}/`)
    for (const path of result.files) console.log(`    ${path}`)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}

async function audit(args: string[]) {
  // The audit product moved to its own binary: @patchbay-mcp/audit-cli, which
  // ships `patchbay-audit`. This subcommand stays functional while the
  // hackathon brand on patchbay-mcp.dev/ is frozen, but prints a one-line
  // deprecation notice so users migrate off.
  process.stderr.write(
    "patchbay audit: deprecated — install @patchbay-mcp/audit-cli for the dedicated binary (`npm i -g @patchbay-mcp/audit-cli && patchbay-audit <target>`). This subcommand will be removed in a future agent release.\n",
  )
  // Reviewer bug #2 (first review): `--auth secret <url>` audited the folder
  // ./secret and leaked the token into the output as a path. Reject the
  // space-form here too so an uninstalled user is not worse off.
  const SHIM_VALUE_FLAGS = new Set([
    '--auth', '--auth-header', '--out', '--format', '--fail-on',
    '--only-tier', '--stdio', '--probe-audience', '--probe-missing-aud',
  ])
  for (const a of args) {
    if (a.startsWith('--') && !a.includes('=') && SHIM_VALUE_FLAGS.has(a)) {
      console.error(`patchbay audit: ${a} needs a value. Write it as ${a}=<value>, not "${a} <value>".`)
      process.exit(2)
    }
  }
  const positional = args.filter((a) => !a.startsWith('--'))
  const stdioCmd = flagValue(args, '--stdio')
  const target = stdioCmd ?? positional[0]
  if (!target) {
    console.error('patchbay audit: missing target (url, directory, or --stdio "<command>")')
    console.error('usage: patchbay audit <url|dir> [--stdio "<cmd>"] [--format=terminal|json|sarif|markdown] [--only-verified] [--only-tier=source-confirmed|runtime-verified|potential-fp] [--json] [--sarif] [--pr-draft] [--out=<path>] [--auth=<token>] [--auth-header="<Name>: <value>"] [--probe-audience=<token>] [--probe-dcr-loopback] [--trust] [--ci] [--no-cta]')
    process.exit(2)
  }
  const FORMATS = ['terminal', 'json', 'sarif', 'markdown'] as const
  type Format = typeof FORMATS[number]
  const formatRaw = flagValue(args, '--format')
  let format: Format | undefined
  if (formatRaw) {
    if (!(FORMATS as readonly string[]).includes(formatRaw)) {
      console.error(`patchbay audit: --format must be one of ${FORMATS.join(', ')}`)
      process.exit(2)
    }
    format = formatRaw as Format
  }
  const asJson = format === 'json' || args.includes('--json')
  const asSarif = format === 'sarif' || args.includes('--sarif')
  const asPrDraft = format === 'markdown' || args.includes('--pr-draft')
  const outPath = flagValue(args, '--out')
  const authToken = flagValue(args, '--auth') ?? process.env.PATCHBAY_AUDIT_TOKEN
  const authHeaderRaw = flagValue(args, '--auth-header') ?? process.env.PATCHBAY_AUDIT_AUTH_HEADER
  let authHeader: { name: string; value: string } | undefined
  if (authHeaderRaw) {
    // Expected shape: "Name: value". Header-token rules per RFC 7230 §3.2.6
    // keep the name to visible ASCII without separators; the value accepts
    // anything but line-folding.
    const colon = authHeaderRaw.indexOf(':')
    if (colon <= 0 || colon === authHeaderRaw.length - 1) {
      console.error('patchbay audit: --auth-header must be "Name: value" (got ' + JSON.stringify(authHeaderRaw) + ')')
      process.exit(2)
    }
    const name = authHeaderRaw.slice(0, colon).trim()
    const value = authHeaderRaw.slice(colon + 1).trim()
    if (!/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(name) || !value) {
      console.error('patchbay audit: --auth-header name must be an HTTP header token and value must be non-empty')
      process.exit(2)
    }
    authHeader = { name, value }
  }
  const probeAudienceToken = flagValue(args, '--probe-audience') ?? process.env.PATCHBAY_PROBE_AUDIENCE_TOKEN
  const probeMissingAudToken = flagValue(args, '--probe-missing-aud') ?? process.env.PATCHBAY_PROBE_MISSING_AUD_TOKEN
  const probeDcrLoopback = args.includes('--probe-dcr-loopback') || process.env.PATCHBAY_PROBE_DCR_LOOPBACK === '1'
  const probeHeadlessOauth = args.includes('--probe-headless-oauth') || process.env.PATCHBAY_PROBE_HEADLESS_OAUTH === '1'
  const probeToolCalls = args.includes('--probe-tool-calls') || process.env.PATCHBAY_PROBE_TOOL_CALLS === '1'
  const trustCurrentManifest = args.includes('--trust')
  const publish = args.includes('--publish')
  const ci = args.includes('--ci')
  const failOnRaw = flagValue(args, '--fail-on')
  const noCta = args.includes('--no-cta')
  const stdio = Boolean(stdioCmd)

  const FAIL_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
  type FailSeverity = typeof FAIL_SEVERITIES[number]
  let failOn: FailSeverity | undefined
  if (failOnRaw) {
    if (!(FAIL_SEVERITIES as readonly string[]).includes(failOnRaw)) {
      console.error(`patchbay audit: --fail-on must be one of ${FAIL_SEVERITIES.join(', ')}`)
      process.exit(2)
    }
    failOn = failOnRaw as FailSeverity
  }

  // Verification-tier filter. --only-verified is shorthand for
  // --only-tier=source-confirmed (what cold-mail outreach needs: patchbay
  // only cites findings it saw in source). --only-tier=<tier> picks any
  // single tier — useful for triage ("show me what still needs manual
  // verification" → --only-tier=potential-fp).
  const VERIFICATION_TIERS = ['source-confirmed', 'runtime-verified', 'potential-fp'] as const
  type VerificationTier = typeof VERIFICATION_TIERS[number]
  const onlyTierRaw = flagValue(args, '--only-tier')
  const onlyVerified = args.includes('--only-verified')
  let onlyTier: VerificationTier | undefined
  if (onlyTierRaw) {
    if (!(VERIFICATION_TIERS as readonly string[]).includes(onlyTierRaw)) {
      console.error(`patchbay audit: --only-tier must be one of ${VERIFICATION_TIERS.join(', ')}`)
      process.exit(2)
    }
    onlyTier = onlyTierRaw as VerificationTier
  } else if (onlyVerified) {
    onlyTier = 'source-confirmed'
  }

  // Reviewer bug #1 (first review): a missing directory exited 0 with
  // "all clean". Gate the directory-audit path on existsSync + isDirectory.
  const isUrlShim = /^https?:\/\//i.test(target)
  if (!stdio && !isUrlShim) {
    const abs = resolve(target)
    if (!existsSync(abs)) {
      console.error(`patchbay audit: no such directory: ${abs}`)
      process.exit(2)
    }
    try {
      if (!statSync(abs).isDirectory()) {
        console.error(`patchbay audit: ${abs} is not a directory.`)
        process.exit(2)
      }
    } catch (e) {
      console.error(`patchbay audit: cannot stat ${abs}: ${(e as Error).message}`)
      process.exit(2)
    }
  }

  const { auditTarget, renderTerminal, renderJson, renderSarif, renderMarkdown } = await import('@patchbay-nebius/audit-core')
  const resolved = stdio ? target : (isUrlShim ? target : resolve(target))
  const report = await auditTarget(resolved, { authToken, authHeader, trustCurrentManifest, probeAudienceToken, probeMissingAudToken, probeDcrLoopback, probeHeadlessOauth, probeToolCalls, stdio })

  if (onlyTier) {
    const before = report.findings.length
    report.findings = report.findings.filter((f) => f.verification === onlyTier)
    const after = report.findings.length
    // Recompute summary so --ci and --fail-on see the filtered set.
    const sev: Record<'critical'|'high'|'medium'|'low'|'info', number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
    for (const f of report.findings) sev[f.severity]++
    report.summary = sev
    console.error(`patchbay audit: filtered to --only-tier=${onlyTier} (${after}/${before} findings kept)`)
  }

  if (publish) {
    try {
      const base = process.env.PATCHBAY_PUBLISH_URL || 'https://patchbay-mcp.dev/audit'
      const res = await fetch(`${base}/api/report`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(report),
      })
      if (res.ok) {
        const j = (await res.json()) as { url?: string; id?: string }
        if (j.url) console.error(`Published report: ${j.url}`)
      } else {
        console.error(`Publish failed: HTTP ${res.status}`)
      }
    } catch (e) {
      console.error(`Publish failed: ${(e as Error).message}`)
    }
  }

  let rendered: string
  if (asJson) rendered = renderJson(report)
  else if (asSarif) rendered = renderSarif(report)
  else if (asPrDraft) rendered = renderMarkdown(report)
  else rendered = renderTerminal(report, { showCta: !noCta })

  if (outPath) {
    writeFileSync(resolve(outPath), rendered, 'utf8')
    console.error(`wrote ${rendered.length} bytes to ${outPath}`)
  } else {
    console.log(rendered)
  }

  // Reviewer bug #4 (first review): --ci passed green on an unreachable
  // server because PROBE-001 only fires at severity info. Anchor the
  // unreachable decision on snapshot state (same shape as audit-cli).
  const shimUnreachable =
    (report.snapshot.remote && report.snapshot.remote.reachable !== true) ||
    (report.snapshot.stdio && !(report.snapshot.stdio.spawned && report.snapshot.stdio.initializeOk))

  if (ci) {
    if (shimUnreachable) {
      console.error(`patchbay audit: target was not reached — --ci cannot judge posture. Exiting 3.`)
      process.exit(3)
    }
    if (report.summary.critical > 0 || report.summary.high > 0) {
      process.exit(1)
    }
  }

  if (failOn) {
    // Exit 1 if there is at least one finding at or above `failOn` severity.
    // Order: critical > high > medium > low > info. --fail-on=high counts crit + high.
    const idx = FAIL_SEVERITIES.indexOf(failOn)
    const triggerSeverities = FAIL_SEVERITIES.slice(0, idx + 1)
    const total = triggerSeverities.reduce((n, s) => n + (report.summary[s] ?? 0), 0)
    if (total > 0) {
      console.error(`patchbay: ${total} finding(s) at severity ${failOn} or higher. Exiting 1.`)
      process.exit(1)
    }
    if (shimUnreachable) {
      console.error(`patchbay audit: target was not reached — --fail-on cannot judge posture. Exiting 3.`)
      process.exit(3)
    }
  }
}

async function auditOauth(args: string[]) {
  process.stderr.write(
    "patchbay audit-oauth: deprecated — use `patchbay-audit oauth <url>` from @patchbay-mcp/audit-cli instead. This subcommand will be removed in a future agent release.\n",
  )
  const positional = args.filter((a) => !a.startsWith('--'))
  const url = positional[0]
  if (!url || !/^https?:\/\//i.test(url)) {
    console.error('patchbay audit-oauth: missing or invalid URL')
    console.error('usage: patchbay audit-oauth <url> [--client-id=<id>] [--scope=<s>] [--timeout=<seconds>] [--no-open] [--verbose] [any patchbay audit flag]')
    process.exit(2)
  }
  const clientId = flagValue(args, '--client-id')
  const scope = flagValue(args, '--scope')
  const timeoutStr = flagValue(args, '--timeout')
  const timeoutSeconds = timeoutStr ? Math.max(10, parseInt(timeoutStr, 10) || 300) : 300
  const noOpen = args.includes('--no-open')
  const verbose = args.includes('--verbose')

  const { loginAndGetToken } = await import('./oauth-login')
  let token: string
  try {
    const result = await loginAndGetToken(url, { clientId, scope, timeoutSeconds, noOpen, verbose })
    process.stderr.write('  Got token (' + (result.scope ?? 'no scope') + ', expires in ' + (result.expiresIn ?? '?') + 's)\n\n')
    token = result.accessToken
  } catch (e) {
    console.error('patchbay audit-oauth: login failed - ' + (e as Error).message)
    process.exit(1)
    return
  }

  // Delegate to the existing audit path with the token wired in. Strip
  // audit-oauth-only flags so the audit arg parser does not choke.
  const AUDIT_OAUTH_FLAGS = new Set(['--client-id', '--scope', '--timeout', '--no-open', '--verbose'])
  const forwarded = args.filter((a) => {
    const name = a.split('=')[0] ?? a
    if (AUDIT_OAUTH_FLAGS.has(name)) return false
    if (a.startsWith('--auth=')) return false  // we are supplying the auth
    if (a.startsWith('--auth-header=')) return false  // mutually exclusive with the OAuth bearer we just minted
    return true
  })
  forwarded.push('--auth=' + token)
  return audit(forwarded)
}

function flagValue(args: string[], flag: string): string | undefined {
  const match = args.find((a) => a.startsWith(`${flag}=`))
  return match?.slice(flag.length + 1)
}

function withLangEnv(env: NodeJS.ProcessEnv, langFlag: string | undefined): NodeJS.ProcessEnv {
  if (!langFlag) return env
  return { ...env, PATCHBAY_LANG: langFlag }
}

function collectFiles(root: string): GeneratedFile[] {
  const out: GeneratedFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue
      const abs = join(dir, entry)
      const st = statSync(abs)
      if (st.isDirectory()) walk(abs)
      else if (entry.endsWith('.ts') || entry.endsWith('.py') || entry === 'README.md') {
        out.push({ path: relative(root, abs).replace(/\\/g, '/'), content: readFileSync(abs, 'utf8') })
      }
    }
  }
  walk(root)
  return out
}

function usageError(message: string): void {
  console.error(`Error: ${message}\n`)
  console.error(HELP)
  process.exit(1)
}

function printEvent(event: RunEvent) {
  switch (event.type) {
    case 'step':
      console.log(`${event.status === 'start' ? '▶' : event.status === 'done' ? '✔' : '✖'} ${event.step}${event.detail ? ` — ${event.detail}` : ''}`)
      break
    case 'log':
      console.log(`    ${event.message}`)
      break
    case 'tests':
      console.log(`    attempt ${event.attempt}: ${event.report.passed}/${event.report.total} passed, typecheck ${event.report.typecheckOk ? 'ok' : 'failed'}`)
      for (const f of event.report.failures) {
        console.log(`      ✖ ${f.name}`)
        if (process.env.PATCHBAY_VERBOSE === '1' && f.message) {
          for (const line of f.message.split('\n').slice(0, 20)) console.log(`         ${line}`)
        }
      }
      break
    case 'usage':
      for (const u of event.usage) console.log(`    ${u.model}: ${u.promptTokens} in / ${u.completionTokens} out, $${u.costUsd.toFixed(4)}`)
      break
    case 'error':
      console.error(`Error: ${event.message}`)
      break
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
