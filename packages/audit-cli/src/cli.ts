#!/usr/bin/env node
import { existsSync, statSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createRequire } from 'node:module'
import {
  checkFlagShape,
  flagValue,
  resolveColor,
  pluralize,
  parseAuthHeader,
  isTargetUnreachable,
  type ColorMode,
} from './helpers'

// Reserved subcommand names. Users who type `patchbay-audit audit <url>`
// (muscle memory from the old `patchbay audit <url>`) should not have
// "audit" interpreted as a directory path. Same for the help / version
// aliases so a stray extra one is caught early.
const RESERVED_FIRST_WORDS = new Set(['audit', 'oauth', 'audit-oauth', 'help', 'version'])

const require = createRequire(import.meta.url)
const PKG = require('../package.json') as { version: string; name: string }

const HELP = `patchbay-audit  ·  scan an MCP server for OAuth 2.1 gaps, poisoning,
auth-walled posture and supply-chain findings.

Usage:
  patchbay-audit <url>                    audit a running MCP server
  patchbay-audit <directory>              audit an MCP server's source tree
  patchbay-audit --stdio="<command>"      audit a stdio MCP server
  patchbay-audit oauth <url>              browser login, then audit
  patchbay-audit help                     this message
  patchbay-audit version                  print version and exit

Output:
  --format=terminal|json|sarif|markdown   output shape. Default terminal.
  --out=<path>                            write to a file instead of stdout.
  --color=auto|always|never               ANSI colors. Default auto (on only when
                                          stdout is a TTY and NO_COLOR is not set).
  --no-cta                                hide the "fix this" footer.
  --only-tier=<tier>                      keep only findings in one verification tier:
                                          source-confirmed | runtime-verified | potential-fp.
  --only-verified                         shorthand for --only-tier=source-confirmed.

Credentials:
  --auth=<token>                          bearer token. Equivalent to
                                          Authorization: Bearer <token>. Prefer the
                                          environment variable below to keep the
                                          token out of your shell history.
  --auth-header="<Name>: <value>"         custom auth header for non-bearer schemes.

Active probes (opt-in — each sends extra traffic to the target):
  --probe-audience=<token>                RFC 8707 audience-binding probe.
  --probe-missing-aud=<token>             RFC 8707 missing-aud probe.
  --probe-dcr-loopback                    DCR (RFC 7591) loopback redirect probe.
  --probe-headless-oauth                  headless OAuth token-exchange probe.
  --probe-tool-calls                      exercise a tool call for AUDIT-001 / rate limits.

Exit codes (CI):
  --ci                                    exit 1 on any critical or high finding.
  --fail-on=<severity>                    exit 1 on any finding at or above <severity>:
                                          critical | high | medium | low | info.
                                          exit 3 when the server could not be reached
                                          (so "no findings because nothing was probed"
                                          does not pass as clean).
  --publish                               POST the report to patchbay-mcp.dev/audit
                                          and print the hosted URL on stderr.
  --trust                                 trust the current manifest (source audits).

Environment:
  PATCHBAY_AUDIT_TOKEN                    default for --auth. Preferred over the flag.
  PATCHBAY_AUDIT_AUTH_HEADER              default for --auth-header ("Name: value").
  PATCHBAY_PROBE_AUDIENCE_TOKEN           default for --probe-audience.
  PATCHBAY_PROBE_MISSING_AUD_TOKEN        default for --probe-missing-aud.
  PATCHBAY_PROBE_DCR_LOOPBACK=1           enable --probe-dcr-loopback.
  PATCHBAY_PROBE_HEADLESS_OAUTH=1         enable --probe-headless-oauth.
  PATCHBAY_PROBE_TOOL_CALLS=1             enable --probe-tool-calls.
  PATCHBAY_PUBLISH_URL=<url>              override publish base. Default
                                          https://patchbay-mcp.dev/audit.
  NO_COLOR=1                              disable ANSI colors (standard).

Docs:
  https://patchbay-mcp.dev/audit          landing, grades, cohort stats
  https://patchbay-mcp.dev/audit/docs/<check-id>  per-check rationale
`

const FORMATS = ['terminal', 'json', 'sarif', 'markdown'] as const
type Format = (typeof FORMATS)[number]

const FAIL_SEVERITIES = ['critical', 'high', 'medium', 'low', 'info'] as const
type FailSeverity = (typeof FAIL_SEVERITIES)[number]

const VERIFICATION_TIERS = ['source-confirmed', 'runtime-verified', 'potential-fp'] as const
type VerificationTier = (typeof VERIFICATION_TIERS)[number]

const COLOR_MODES = ['auto', 'always', 'never'] as const

export async function main(argv: string[] = process.argv.slice(2)) {
  const first = argv[0]

  // --help wins wherever it stands: `patchbay-audit <dir> --help` must not start a scan.
  if (!first || first === 'help' || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(HELP + '\n')
    process.exit(0)
  }
  if (first === 'version' || first === '--version' || first === '-v') {
    process.stdout.write(`patchbay-audit ${PKG.version}\n`)
    process.exit(0)
  }

  const issues = checkFlagShape(argv)
  if (issues.length > 0) {
    const i = issues[0]!
    if (i.kind === 'missing-value') {
      usageError(
        `${i.flag} needs a value. Write it as ${i.flag}=<value>; a space after the flag or an empty value ` +
          `(for example an unset shell variable) does not count.`,
      )
    } else if (i.kind === 'unknown-short-flag') {
      usageError(`unknown short flag: ${i.flag}. Use \`--help\` for the long form.`)
    } else {
      usageError(`unknown flag: ${i.flag}.`)
    }
  }

  if (first === 'oauth' || first === 'audit-oauth') {
    return auditOauth(argv.slice(1))
  }

  // Reject `patchbay-audit audit <url>` (old muscle memory from the
  // agent CLI's subcommand form). Without this, "audit" lands as a
  // positional target and we get a confusing "no such directory: audit".
  if (first === 'audit') {
    usageError('the dedicated binary is `patchbay-audit`, no subcommand. Run `patchbay-audit <url|dir>` directly.')
  }

  return audit(argv)
}

async function audit(args: string[]) {
  const positional = args.filter((a) => !a.startsWith('-'))
  const stdioCmd = flagValue(args, '--stdio')
  const target = stdioCmd ?? positional[0]
  if (!target) {
    usageError('missing target. Pass a URL, a directory, or --stdio="<command>".')
  }

  // Reject an unexplained second positional. `patchbay-audit <url> <extra>`
  // used to silently drop <extra>, hiding a bug where a flag was typed
  // without the leading --.
  if (!stdioCmd && positional.length > 1) {
    usageError(`unexpected extra argument: ${JSON.stringify(positional[1])}. Only one target is accepted per run.`)
  }
  if (stdioCmd && positional.length > 0) {
    usageError(`cannot combine --stdio with a positional target (${JSON.stringify(positional[0])}).`)
  }

  const formatRaw = flagValue(args, '--format')
  let format: Format = 'terminal'
  let formatSource = 'default'
  if (formatRaw) {
    if (!(FORMATS as readonly string[]).includes(formatRaw)) {
      usageError(`--format must be one of ${FORMATS.join(', ')}.`)
    }
    format = formatRaw as Format
    formatSource = `--format=${formatRaw}`
  }
  // Legacy aliases. Used to be accepted silently alongside --format with
  // the last-one-wins rule hidden from the user; now we reject a conflict
  // instead of quietly picking one.
  const legacyAliases: Array<{ flag: string; value: Format }> = [
    { flag: '--json', value: 'json' },
    { flag: '--sarif', value: 'sarif' },
    { flag: '--pr-draft', value: 'markdown' },
  ]
  for (const alias of legacyAliases) {
    if (args.includes(alias.flag)) {
      if (formatSource !== 'default' && alias.value !== format) {
        usageError(
          `format conflict: ${formatSource} and ${alias.flag} ask for different output shapes. Pick one.`,
        )
      }
      format = alias.value
      formatSource = alias.flag
    }
  }

  const authToken = flagValue(args, '--auth') ?? process.env.PATCHBAY_AUDIT_TOKEN
  const authHeaderRaw = flagValue(args, '--auth-header') ?? process.env.PATCHBAY_AUDIT_AUTH_HEADER
  let authHeader: { name: string; value: string } | undefined
  if (authHeaderRaw) {
    const parsed = parseAuthHeader(authHeaderRaw)
    if (!parsed.ok) usageError(parsed.message)
    authHeader = { name: parsed.name, value: parsed.value }
  }

  const probeAudienceToken = flagValue(args, '--probe-audience') ?? process.env.PATCHBAY_PROBE_AUDIENCE_TOKEN
  const probeMissingAudToken = flagValue(args, '--probe-missing-aud') ?? process.env.PATCHBAY_PROBE_MISSING_AUD_TOKEN
  const probeDcrLoopback = args.includes('--probe-dcr-loopback') || process.env.PATCHBAY_PROBE_DCR_LOOPBACK === '1'
  const probeHeadlessOauth = args.includes('--probe-headless-oauth') || process.env.PATCHBAY_PROBE_HEADLESS_OAUTH === '1'
  const probeToolCalls = args.includes('--probe-tool-calls') || process.env.PATCHBAY_PROBE_TOOL_CALLS === '1'
  const trustCurrentManifest = args.includes('--trust')
  const publish = args.includes('--publish')
  const ci = args.includes('--ci')
  const noCta = args.includes('--no-cta')
  const outPath = flagValue(args, '--out')
  const stdio = Boolean(stdioCmd)

  const failOnRaw = flagValue(args, '--fail-on')
  let failOn: FailSeverity | undefined
  if (failOnRaw) {
    if (!(FAIL_SEVERITIES as readonly string[]).includes(failOnRaw)) {
      usageError(`--fail-on must be one of ${FAIL_SEVERITIES.join(', ')}.`)
    }
    failOn = failOnRaw as FailSeverity
  }

  const onlyTierRaw = flagValue(args, '--only-tier')
  const onlyVerified = args.includes('--only-verified')
  let onlyTier: VerificationTier | undefined
  if (onlyTierRaw) {
    if (!(VERIFICATION_TIERS as readonly string[]).includes(onlyTierRaw)) {
      usageError(`--only-tier must be one of ${VERIFICATION_TIERS.join(', ')}.`)
    }
    onlyTier = onlyTierRaw as VerificationTier
  } else if (onlyVerified) {
    onlyTier = 'source-confirmed'
  }
  if (onlyVerified && onlyTierRaw && onlyTierRaw !== 'source-confirmed') {
    usageError(`filter conflict: --only-verified means --only-tier=source-confirmed, but --only-tier=${onlyTierRaw} was also given. Pick one.`)
  }

  const colorRaw = flagValue(args, '--color') ?? 'auto'
  if (!(COLOR_MODES as readonly string[]).includes(colorRaw)) {
    usageError(`--color must be one of ${COLOR_MODES.join(', ')}.`)
  }
  const colorOn = resolveColor(colorRaw as ColorMode, Boolean(outPath), {
    noColor: process.env.NO_COLOR,
    isTTY: Boolean(process.stdout.isTTY),
  })

  const isUrl = /^https?:\/\//i.test(target!)
  if (!stdio && !isUrl) {
    const abs = resolve(target!)
    if (!existsSync(abs)) {
      process.stderr.write(`patchbay-audit: no such directory: ${abs}\n`)
      process.exit(2)
    }
    // existsSync passes for regular files too, but probeDirectory walks
    // a tree. A file target used to produce "0 findings" and exit 0.
    try {
      if (!statSync(abs).isDirectory()) {
        process.stderr.write(
          `patchbay-audit: ${abs} is not a directory. Pass the repository root, not an individual file.\n`,
        )
        process.exit(2)
      }
    } catch (e) {
      process.stderr.write(`patchbay-audit: cannot stat ${abs}: ${(e as Error).message}\n`)
      process.exit(2)
    }
  }

  const { auditTarget, renderTerminal, renderJson, renderSarif, renderMarkdown } = await import(
    '@patchbay-nebius/audit-core'
  )
  const resolved = stdio ? target! : isUrl ? target! : resolve(target!)
  const report = await auditTarget(resolved, {
    authToken,
    authHeader,
    trustCurrentManifest,
    probeAudienceToken,
    probeMissingAudToken,
    probeDcrLoopback,
    probeHeadlessOauth,
    probeToolCalls,
    stdio,
  })

  if (onlyTier) {
    const before = report.findings.length
    report.findings = report.findings.filter((f) => f.verification === onlyTier)
    const after = report.findings.length
    const sev: Record<'critical' | 'high' | 'medium' | 'low' | 'info', number> = {
      critical: 0,
      high: 0,
      medium: 0,
      low: 0,
      info: 0,
    }
    for (const f of report.findings) sev[f.severity]++
    report.summary = sev
    process.stderr.write(`patchbay-audit: filtered to --only-tier=${onlyTier} (${after}/${before} findings kept)\n`)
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
        if (j.url) process.stderr.write(`Published report: ${j.url}\n`)
      } else {
        process.stderr.write(`Publish failed: HTTP ${res.status}\n`)
      }
    } catch (e) {
      process.stderr.write(`Publish failed: ${(e as Error).message}\n`)
    }
  }

  let rendered: string
  if (format === 'json') rendered = renderJson(report)
  else if (format === 'sarif') rendered = renderSarif(report)
  else if (format === 'markdown') rendered = renderMarkdown(report)
  else rendered = renderTerminal(report, { showCta: !noCta, color: colorOn })

  if (outPath) {
    writeFileSync(resolve(outPath), rendered, 'utf8')
    process.stderr.write(`wrote ${rendered.length} bytes to ${outPath}\n`)
  } else {
    process.stdout.write(rendered + '\n')
  }

  // Reachability check anchors on snapshot.remote.reachable /
  // (stdio.spawned && stdio.initializeOk), not on PROBE-001 evidence
  // wording. Applies to URL and stdio; directory audits are always
  // reachable if we got this far.
  const unreachable = isTargetUnreachable(report)

  if (ci) {
    if (unreachable) {
      process.stderr.write(
        `patchbay-audit: target was not reached (${stdio ? 'stdio process did not speak MCP' : 'remote did not respond'}) — --ci cannot judge posture. Exiting 3.\n`,
      )
      process.exit(3)
    }
    if (report.summary.critical > 0 || report.summary.high > 0) {
      process.exit(1)
    }
  }

  if (failOn) {
    const idx = FAIL_SEVERITIES.indexOf(failOn)
    const triggerSeverities = FAIL_SEVERITIES.slice(0, idx + 1)
    const total = triggerSeverities.reduce((n, s) => n + (report.summary[s] ?? 0), 0)
    if (total > 0) {
      process.stderr.write(
        `patchbay-audit: ${pluralize(total, 'finding')} at severity ${failOn} or higher. Exiting 1.\n`,
      )
      process.exit(1)
    }
    if (unreachable) {
      process.stderr.write(
        `patchbay-audit: target was not reached (${stdio ? 'stdio process did not speak MCP' : 'remote did not respond'}) — --fail-on cannot judge posture. Exiting 3.\n`,
      )
      process.exit(3)
    }
  }
}

async function auditOauth(args: string[]) {
  const positional = args.filter((a) => !a.startsWith('-'))
  const url = positional[0]
  if (!url || !/^https?:\/\//i.test(url)) {
    usageError('oauth needs a URL (https://… or http://…).')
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
    const result = await loginAndGetToken(url!, { clientId, scope, timeoutSeconds, noOpen, verbose })
    process.stderr.write(`  Got token (${result.scope ?? 'no scope'}, expires in ${result.expiresIn ?? '?'}s)\n\n`)
    token = result.accessToken
  } catch (e) {
    process.stderr.write(`patchbay-audit oauth: login failed — ${(e as Error).message}\n`)
    process.exit(1)
    return
  }

  const OAUTH_FLAGS = new Set(['--client-id', '--scope', '--timeout', '--no-open', '--verbose'])
  const forwarded = args.filter((a) => {
    const name = a.split('=')[0] ?? a
    if (OAUTH_FLAGS.has(name)) return false
    if (a.startsWith('--auth=')) return false
    if (a.startsWith('--auth-header=')) return false
    return true
  })
  forwarded.push(`--auth=${token}`)
  return audit(forwarded)
}

function usageError(message: string): never {
  process.stderr.write(`patchbay-audit: ${message} (see \`patchbay-audit help\`)\n`)
  process.exit(2)
}

// cli.ts does NOT self-invoke. The installed binary is dist/bin.js, which
// imports main() and calls it unconditionally — avoiding the symlink /
// Windows path-mismatch trap that `process.argv[1] === import.meta.url`
// would introduce. Keep main() exported for the tests and for bin.ts.
