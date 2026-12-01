#!/usr/bin/env node
/**
 * patchbay MCP server (stdio transport).
 *
 * Exposes seven tools to any MCP client (Claude Code, Codex, Cursor):
 *   - audit_mcp_server:    scan any remote MCP server URL (or local connector dir)
 *                          for OAuth 2.1 and security gaps, returns letter grade
 *                          and full findings list
 *   - get_leaderboard_rank: look up a host on patchbay's public leaderboard and
 *                           return its grade, score, finding breakdown and report URL
 *   - explain_finding:      fetch the reference entry for a patchbay check id
 *                           (what it means, how to fix, which spec it maps to)
 *   - build_connector:     full pipeline, returns generated files (TypeScript or Python)
 *   - research_api:        plan + API research, returns the spec
 *   - scan_repo:           walk a repo and report integration opportunities
 *   - verify_code:         type-check + vitest/pytest an existing connector (with repair loop)
 *
 * Each pipeline tool streams patchbay's internal step/log/tests events as MCP
 * logging notifications and, when a client passes a progressToken, as progress
 * updates, so the client can render a live spinner while the agent works.
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

// Load .env.local from the repo root (two levels up from packages/mcp/src/).
// Lets Claude Code / Codex / Cursor launch the server with no explicit env
// wiring; the credentials just need to live in the checkout like for the CLI.
loadRepoEnv()

const { loadConfig, missingLiveKeys, scanRepo, startResearch, startRun, startVerify } = await import('@patchbay-nebius/agent')
const { auditTarget, letterGrade, score: scoreFn } = await import('@patchbay-nebius/audit-core')
type GeneratedFile = import('@patchbay-nebius/agent').GeneratedFile
type Opportunity = import('@patchbay-nebius/agent').Opportunity
type RunEvent = import('@patchbay-nebius/agent').RunEvent

function loadRepoEnv(): void {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(here, '..', '..', '..', '.env.local'),       // packages/mcp/src/.. -> repo root
    resolve(here, '..', '..', '..', '..', '.env.local'), // packages/mcp/dist/src -> repo root (built layout)
    resolve(process.cwd(), '.env.local'),                 // fallback: wherever the host launched us
  ]
  for (const path of candidates) {
    if (!existsSync(path)) continue
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (!match) continue
      const key = match[1]!
      if (process.env[key] !== undefined) continue // host env wins
      let value = match[2] ?? ''
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1)
      }
      process.env[key] = value
    }
    process.stderr.write(`patchbay MCP: loaded env from ${path}\n`)
    return
  }
}

// Kept in sync with packages/mcp/package.json by the release step; loading
// the file at runtime would require fs lookups that dist/ cannot rely on
// across different host launchers (absolute path, pkg-wrapped install, etc).
const VERSION = '0.4.1'

const server = new McpServer({ name: 'patchbay', version: VERSION })

// MCP SDK's registerTool inference blows past TS's instantiation depth once more than
// one tool with a zod schema is registered. The three tool definitions below are
// correct and typecheck in isolation; we erase the generic entry point here to keep
// `tsc --noEmit` under the 100-step budget without changing runtime behaviour.
const registerTool = server.registerTool.bind(server) as (
  name: string,
  config: Record<string, unknown>,
  handler: (args: Record<string, unknown>, extra: ToolExtra) => Promise<unknown>,
) => void

const fileSchema = z.object({
  path: z.string().describe('Relative path inside the connector (e.g. src/connector.ts)'),
  content: z.string().describe('File contents as UTF-8 text'),
})

registerTool(
  'build_connector',
  {
    title: 'Build a connector',
    description:
      'Describe an integration in one sentence ("When X happens in A, do Y in B"). ' +
      'patchbay plans it, researches both APIs, generates a connector with tests and a README, ' +
      'then verifies it in a sandbox with up to N repair attempts. Default language is TypeScript ' +
      '(vitest); set lang: "py" for Python 3.12 (pytest). Falls back to the recorded TypeScript ' +
      'replay run when live API keys are missing.',
    inputSchema: {
      prompt: z.string().min(4).describe('One-sentence integration description'),
      lang: z.enum(['ts', 'py']).optional().describe('Target language. "ts" (default) emits TypeScript+vitest; "py" emits Python 3.12+pytest. Live keys required for "py".'),
      maxAttempts: z.number().int().min(1).max(5).optional().describe('Repair attempts, default from PATCHBAY_MAX_ATTEMPTS'),
    },
  },
  async (args, extra) => {
    const { prompt, lang, maxAttempts } = args as { prompt: string; lang?: 'ts' | 'py'; maxAttempts?: number }
    const config = loadConfig()
    if (lang) config.lang = lang
    if (maxAttempts) config.maxAttempts = maxAttempts
    return runToolStream(extra, startRun(prompt, config), { includeFiles: true })
  },
)

registerTool(
  'research_api',
  {
    title: 'Research an integration',
    description:
      'Plan + Tavily-backed API research only. Returns the connector plan, the ranked ' +
      'documentation sources, and a normalized API spec (endpoints, auth, example payloads). ' +
      'No code is generated and no sandbox is used, so this is cheap and fast.',
    inputSchema: {
      prompt: z.string().min(4).describe('One-sentence integration description'),
    },
  },
  async (args, extra) => {
    const { prompt } = args as { prompt: string }
    return runToolStream(extra, startResearch(prompt, loadConfig()), { includeSpec: true })
  },
)

registerTool(
  'scan_repo',
  {
    title: 'Scan a repo for integration opportunities',
    description:
      'Walk a repository (local directory or shallow-cloned GitHub URL) and report the integration ' +
      'opportunities patchbay could build: webhook handlers with TODO/empty bodies, .env.example ' +
      'entries pointing at vendor APIs with no implementation, TODO/FIXME comments mentioning vendors, ' +
      'and vendor SDKs imported but barely used. Understands TypeScript/JavaScript (Express/Next/Fastify ' +
      'routes) AND Python (FastAPI/Flask routes, pass bodies, raise NotImplementedError). Returns a ' +
      'ranked list, each item with a ready-to-run prompt the agent can hand straight to build_connector. ' +
      'Instant, free (no LLM / sandbox), auditable regex-only output.',
    inputSchema: {
      path: z.string().min(1).describe('Absolute path to a repo directory on disk, or a GitHub URL (https://github.com/<owner>/<repo> — shallow-cloned to a tempdir and scanned).'),
      topN: z.number().int().min(1).max(50).optional().describe('How many top-ranked opportunities to return. Default 15.'),
    },
  },
  async (args, extra) => {
    const { path, topN } = args as { path: string; topN?: number }
    let scanPath = path
    let cleanup: (() => Promise<void>) | null = null
    try {
      // Accept GitHub URLs: shallow-clone into a tmpdir so clients can scan any public repo
      // without having it checked out locally.
      if (/^https?:\/\/github\.com\//i.test(path) || /^git@github\.com:/i.test(path)) {
        const { tmpdir } = await import('node:os')
        const { execFileSync } = await import('node:child_process')
        const { rm } = await import('node:fs/promises')
        const { join } = await import('node:path')
        const target = join(tmpdir(), `patchbay-mcp-scan-${Date.now()}`)
        execFileSync('git', ['clone', '--depth=1', '--', path, target], { stdio: 'pipe' })
        scanPath = target
        cleanup = async () => { await rm(target, { recursive: true, force: true }) }
      }
      await extra.sendNotification({
        method: 'notifications/message',
        params: { level: 'info', logger: 'patchbay', data: `scanning ${path}` },
      }).catch(() => undefined)
      const opportunities = scanRepo(scanPath)
      const picked = opportunities.slice(0, topN ?? 15)
      const vendors = [...new Set(picked.flatMap((o) => o.vendors))].sort()
      const summary = `${opportunities.length} opportunities found (${picked.length} shown)${vendors.length ? ` across ${vendors.length} vendors: ${vendors.slice(0, 10).join(', ')}${vendors.length > 10 ? ', …' : ''}` : ''}`
      return {
        content: [{ type: 'text' as const, text: summary + '\n\n' + picked.map((o, i) => `${i + 1}. [${o.kind}] ${o.file}:${o.line} (score ${o.score})\n   ${o.prompt}`).join('\n\n') }],
        structuredContent: {
          scanned: path,
          total: opportunities.length,
          opportunities: picked.map((o: Opportunity) => ({
            kind: o.kind,
            file: o.file,
            line: o.line,
            score: o.score,
            vendors: o.vendors,
            evidence: o.evidence,
            prompt: o.prompt,
          })),
        },
      }
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    } finally {
      if (cleanup) await cleanup().catch(() => undefined)
    }
  },
)

registerTool(
  'verify_code',
  {
    title: 'Verify a connector',
    description:
      'Type-check and test an existing connector (files you provide as {path, content}) in an isolated ' +
      'Nebius sandbox, with up to N repair attempts from the strong model. For TypeScript (default) ' +
      'the gate is tsc + vitest; for Python (lang: "py") it is compileall + pytest. ' +
      'Requires live keys (NEBIUS_API_KEY, NEBIUS_AI_PROJECT); returns the final test report and ' +
      'the (possibly repaired) files.',
    inputSchema: {
      files: z.array(fileSchema).min(1).describe('Connector files. For TS, include src/connector.ts + a *.test.ts; for Python, include connector.py + test_connector.py.'),
      lang: z.enum(['ts', 'py']).optional().describe('Target language the files are in. "ts" (default) or "py". If omitted, auto-detected from file extensions.'),
      maxAttempts: z.number().int().min(1).max(5).optional().describe('Repair attempts, default from PATCHBAY_MAX_ATTEMPTS'),
    },
  },
  async (args, extra) => {
    const { files, lang, maxAttempts } = args as { files: GeneratedFile[]; lang?: 'ts' | 'py'; maxAttempts?: number }
    const config = loadConfig()
    // Auto-detect from file extensions when the caller didn't say — a connector.py means Python.
    const resolvedLang = lang ?? (files.some((f) => f.path.endsWith('.py')) ? 'py' : 'ts')
    config.lang = resolvedLang
    if (maxAttempts) config.maxAttempts = maxAttempts
    const missing = missingLiveKeys(config)
    if (config.mock || missing.length) {
      return errorResult(
        `verify_code needs live keys. Missing: ${missing.join(', ') || 'PATCHBAY_MOCK=false'}. ` +
          'Set them in the MCP server env (see docs/mcp-setup.md).',
      )
    }
    return runToolStream(extra, startVerify(files, config), { includeFiles: true })
  },
)

registerTool(
  'audit_mcp_server',
  {
    title: 'Audit an MCP server for OAuth 2.1 and security gaps',
    description:
      'Scan a remote MCP server URL (or a local MCP connector directory) for OAuth 2.1, RFC 8707 ' +
      'audience validation, RFC 8252 loopback redirects, OAuth metadata, scope posture, secret surface, ' +
      'tool manifest drift, and tool-description prompt injection patterns. Returns a letter grade, ' +
      'numeric score and the full findings list. ' +
      'Runs zero-auth probing by default (metadata-level checks only). Pass "authToken" to probe behind ' +
      'authentication. Pass "probeAudienceToken" to enable AUDIENCE-001 (cross-audience token check, ' +
      'RFC 8707). Pass "probeMissingAudToken" to enable AUDIENCE-002 (missing-aud-claim check, catches the ' +
      'if (aud && aud !== me) reject early-exit bug). Pass "probeDcrLoopback: true" to enable AUTH-006 ' +
      '(writes a throw-away client registration to the authorization server). Pass "probeHeadlessOauth: true" ' +
      'to enable the OAuth 2.1 conformance battery (PKCE-001 missing PKCE, PKCE-002 plain PKCE, IMPLICIT-001 ' +
      'implicit grant, REDIRECT-002 unregistered redirect_uri). The scanner never calls any of the ' +
      'server\'s tools.',
    inputSchema: {
      target: z.string().min(1).describe('MCP server URL (https://...) or absolute path to a local connector directory.'),
      authToken: z.string().optional().describe('Bearer token to send on every probe request. Use for servers that require authentication beyond initialize.'),
      authHeader: z.object({
        name: z.string().min(1).describe('HTTP header name, e.g. "x-api-key" or "Authorization".'),
        value: z.string().min(1).describe('HTTP header value sent verbatim, e.g. "sk-..." or "Token sk-...".'),
      }).optional().describe('Arbitrary auth header for servers using non-Bearer schemes. Wins if both authToken and authHeader are set.'),
      probeAudienceToken: z.string().optional().describe('Bearer token minted for a DIFFERENT resource on the same authorization server. Enables AUDIENCE-001 (RFC 8707 cross-audience check).'),
      probeMissingAudToken: z.string().optional().describe('Bearer token whose JWT payload has NO aud claim at all. Enables AUDIENCE-002 (catches `if (aud && aud !== me) reject` early-exit bug per RFC 9068 Section 4).'),
      probeDcrLoopback: z.boolean().optional().describe('Opt into AUTH-006 active Dynamic Client Registration loopback probe (RFC 8252 Section 7.3). Writes a throw-away client to the authorization server; off by default.'),
      probeHeadlessOauth: z.boolean().optional().describe('Opt into the OAuth 2.1 conformance battery (PKCE-001, PKCE-002, IMPLICIT-001, REDIRECT-002). Registers a throw-away client via DCR, then sends four crafted /authorize requests. Off by default.'),
      timeoutMs: z.number().int().min(500).max(30000).optional().describe('Per-request timeout in milliseconds. Default 8000.'),
    },
  },
  async (args) => {
    const { target, authToken, authHeader, probeAudienceToken, probeMissingAudToken, probeDcrLoopback, probeHeadlessOauth, timeoutMs } = args as {
      target: string
      authToken?: string
      authHeader?: { name: string; value: string }
      probeAudienceToken?: string
      probeMissingAudToken?: string
      probeDcrLoopback?: boolean
      probeHeadlessOauth?: boolean
      timeoutMs?: number
    }
    try {
      const report = await auditTarget(target, {
        timeoutMs: timeoutMs ?? 8000,
        authToken,
        authHeader,
        probeAudienceToken,
        probeMissingAudToken,
        probeDcrLoopback,
        probeHeadlessOauth,
      })
      const num = scoreFn(report.summary)
      const grade = letterGrade(num)
      const bySev = (['critical', 'high', 'medium', 'low', 'info'] as const)
        .map((s) => `${report.summary[s]} ${s}`)
        .filter((line) => !line.startsWith('0 '))
        .join(', ') || 'no findings'
      const header = `${target} → Grade ${grade} (${num}/100) · ${bySev}`
      const body = report.findings.length
        ? '\n\n' + report.findings.map((f) =>
          `[${f.severity.toUpperCase()}] ${f.id}: ${f.title}\n  Evidence: ${f.evidence}\n  Fix: ${f.fix ?? '(no fix guidance)'}${f.docsUrl ? `\n  Docs: ${f.docsUrl}` : ''}`,
        ).join('\n\n')
        : '\n\nEvery check passed. No findings on this scan.'
      return {
        content: [{ type: 'text' as const, text: header + body }],
        structuredContent: {
          target: report.target,
          grade,
          score: num,
          summary: report.summary,
          findings: report.findings,
          durationMs: report.durationMs,
        },
      }
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  },
)

// Public endpoints the two lookup tools read from. Overridable for tests
// or if the deployment needs to point somewhere else.
const PATCHBAY_BASE_URL = process.env.PATCHBAY_BASE_URL ?? 'https://patchbay-mcp.dev'

interface LeaderboardEntry {
  slug: string
  host: string
  url: string
  grade: 'A' | 'B' | 'C' | 'D' | 'F'
  score: number
  findings: { critical: number; high: number; medium: number; low: number; info: number }
  topFindings?: Array<{ id: string; severity: string; title: string }>
  capturedAt?: string
}

interface LeaderboardSnapshotShape {
  capturedAt: string
  entries: LeaderboardEntry[]
}

// 10-minute in-memory cache. The snapshot refreshes server-side weekly, so a
// cold fetch per hour-long client session is already too often.
let leaderboardCache: { at: number; data: LeaderboardSnapshotShape } | null = null
const LEADERBOARD_TTL_MS = 10 * 60 * 1000

async function loadLeaderboard(): Promise<LeaderboardSnapshotShape> {
  const now = Date.now()
  if (leaderboardCache && now - leaderboardCache.at < LEADERBOARD_TTL_MS) {
    return leaderboardCache.data
  }
  const response = await fetch(`${PATCHBAY_BASE_URL}/api/leaderboard`, {
    headers: { accept: 'application/json', 'user-agent': `patchbay-mcp/${VERSION}` },
  })
  if (!response.ok) {
    throw new Error(`Leaderboard API returned ${response.status} ${response.statusText}`)
  }
  const data = (await response.json()) as LeaderboardSnapshotShape
  leaderboardCache = { at: now, data }
  return data
}

function normalizeHost(input: string): string {
  let s = input.trim().toLowerCase()
  if (s.startsWith('http://')) s = s.slice(7)
  if (s.startsWith('https://')) s = s.slice(8)
  const slash = s.indexOf('/')
  if (slash !== -1) s = s.slice(0, slash)
  return s
}

registerTool(
  'get_leaderboard_rank',
  {
    title: 'Look up an MCP server host on the patchbay public leaderboard',
    description:
      'Fetch the current grade and finding breakdown for a specific MCP server host from the ' +
      'patchbay public leaderboard. Use this to check how a server you know (or your own) ' +
      'currently scores without re-running a full audit. Returns grade (A-F), score 0-100, ' +
      'per-severity finding counts, top findings, and the public report URL. Returns a not-found ' +
      'result when the host is not part of the latest sweep (not on the leaderboard; use ' +
      'audit_mcp_server for an on-demand scan in that case).',
    inputSchema: {
      host: z.string().min(1).describe(
        'The server host. Accepts a bare hostname (mcp.example.com), a full URL ' +
        '(https://mcp.example.com/mcp) or a slug as the leaderboard emits them. ' +
        'URL schemes and paths are stripped.',
      ),
    },
  },
  async (args) => {
    const { host } = args as { host: string }
    try {
      const snapshot = await loadLeaderboard()
      const needle = normalizeHost(host)
      const entry = snapshot.entries.find((e) => {
        const entryHost = normalizeHost(e.host ?? '')
        const entrySlug = (e.slug ?? '').toLowerCase()
        return entryHost === needle || entrySlug === needle || entryHost.endsWith('.' + needle)
      })
      if (!entry) {
        return {
          content: [{
            type: 'text' as const,
            text: `No leaderboard entry for "${host}". The latest sweep (${snapshot.capturedAt}) covers ${snapshot.entries.length} graded servers; this host is not in it. Use audit_mcp_server to scan it on demand.`,
          }],
          structuredContent: { found: false, host: needle, capturedAt: snapshot.capturedAt, cohortSize: snapshot.entries.length },
        }
      }
      const findings = entry.findings
      const bySev = (['critical', 'high', 'medium', 'low', 'info'] as const)
        .map((s) => `${findings[s]} ${s}`)
        .filter((line) => !line.startsWith('0 '))
        .join(', ') || 'no findings'
      const reportUrl = `${PATCHBAY_BASE_URL}/leaderboard/${entry.slug}`
      const top = (entry.topFindings ?? []).slice(0, 5)
        .map((f) => `  [${f.severity.toUpperCase()}] ${f.id}: ${f.title}`)
        .join('\n')
      const header = `${entry.host} → Grade ${entry.grade} (${entry.score}/100) · ${bySev}\nReport: ${reportUrl}`
      const text = top ? `${header}\n\nTop findings:\n${top}` : header
      return {
        content: [{ type: 'text' as const, text }],
        structuredContent: {
          found: true,
          host: entry.host,
          slug: entry.slug,
          grade: entry.grade,
          score: entry.score,
          findings: entry.findings,
          topFindings: entry.topFindings ?? [],
          reportUrl,
          capturedAt: snapshot.capturedAt,
        },
      }
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  },
)

// Doc-content cache. Parses the /llms-full.txt we publish, which already
// inlines every check-reference page.
let docsCache: { at: number; byId: Map<string, string> } | null = null
const DOCS_TTL_MS = 60 * 60 * 1000

async function loadDocs(): Promise<Map<string, string>> {
  const now = Date.now()
  if (docsCache && now - docsCache.at < DOCS_TTL_MS) return docsCache.byId
  const response = await fetch(`${PATCHBAY_BASE_URL}/llms-full.txt`, {
    headers: { accept: 'text/plain', 'user-agent': `patchbay-mcp/${VERSION}` },
  })
  if (!response.ok) {
    throw new Error(`llms-full.txt returned ${response.status} ${response.statusText}`)
  }
  const body = await response.text()
  const byId = new Map<string, string>()
  const re = /\n### ([A-Z][A-Z0-9-]+) — ([^\n]+)\n([\s\S]*?)(?=\n### [A-Z]|\n---\n)/g
  let match: RegExpExecArray | null
  while ((match = re.exec(body)) !== null) {
    const id = match[1]!.toLowerCase()
    byId.set(id, `### ${match[1]} — ${match[2]}\n${match[3]}`.trim())
  }
  docsCache = { at: now, byId }
  return byId
}

registerTool(
  'explain_finding',
  {
    title: 'Explain a patchbay check (what it means, how to fix it)',
    description:
      'Fetch the reference entry for a patchbay check id (AUTH-001, POISONING-003, ' +
      'SESSION-BINDING-001, UPSTREAM-IDENTITY-BYPASS-001, etc.). Returns the check\'s severity, ' +
      'one-liner, full explanation, fix guidance, the spec clause it maps to, and the canonical ' +
      'documentation URL. Use this after audit_mcp_server returns a finding to give the agent ' +
      'the context needed to write a fix.',
    inputSchema: {
      checkId: z.string().min(1).describe(
        'The check identifier, case-insensitive (e.g. "AUTH-001", "poisoning-003", "SESSION-BINDING-001").',
      ),
    },
  },
  async (args) => {
    const { checkId } = args as { checkId: string }
    try {
      const docs = await loadDocs()
      const id = checkId.trim().toLowerCase()
      const entry = docs.get(id)
      if (!entry) {
        const known = Array.from(docs.keys()).sort().slice(0, 20).join(', ')
        return {
          content: [{
            type: 'text' as const,
            text: `Unknown check id "${checkId}". Known ids start with: ${known}${docs.size > 20 ? ` (${docs.size} total)` : ''}. See ${PATCHBAY_BASE_URL}/docs for the full catalog.`,
          }],
          structuredContent: { found: false, checkId: id, knownCount: docs.size },
        }
      }
      return {
        content: [{ type: 'text' as const, text: entry }],
        structuredContent: {
          found: true,
          checkId: id,
          markdown: entry,
          docsUrl: `${PATCHBAY_BASE_URL}/docs/${id}`,
        },
      }
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  },
)

type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>

interface StreamOptions {
  includeFiles?: boolean
  includeSpec?: boolean
}

async function runToolStream(
  extra: ToolExtra,
  stream: AsyncGenerator<RunEvent>,
  opts: StreamOptions,
): Promise<{ content: { type: 'text'; text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }> {
  const progressToken = extra._meta?.progressToken
  const events: RunEvent[] = []
  let stepCount = 0
  const totalSteps = 5

  const log = async (level: 'info' | 'error', message: string) => {
    try {
      await extra.sendNotification({
        method: 'notifications/message',
        params: { level, logger: 'patchbay', data: message },
      })
    } catch {
      // Client may not have subscribed to logging; ignore.
    }
  }

  const progress = async (message: string) => {
    if (progressToken === undefined || progressToken === null) return
    try {
      await extra.sendNotification({
        method: 'notifications/progress',
        params: { progressToken, progress: stepCount, total: totalSteps, message },
      })
    } catch {
      // ignore
    }
  }

  try {
    for await (const event of stream) {
      events.push(event)
      if (event.type === 'step') {
        if (event.status === 'start') {
          await log('info', `▶ ${event.step}${event.detail ? ` — ${event.detail}` : ''}`)
          await progress(event.step)
        } else if (event.status === 'done') {
          stepCount++
          await log('info', `✔ ${event.step}${event.detail ? ` — ${event.detail}` : ''}`)
          await progress(`${event.step} done`)
        } else {
          await log('error', `✖ ${event.step}${event.detail ? ` — ${event.detail}` : ''}`)
        }
      } else if (event.type === 'log') {
        await log('info', `    ${event.message}`)
      } else if (event.type === 'tests') {
        await log(
          event.report.failed ? 'error' : 'info',
          `attempt ${event.attempt}: ${event.report.passed}/${event.report.total} tests, typecheck ${
            event.report.typecheckOk ? 'ok' : 'failed'
          }`,
        )
      } else if (event.type === 'error') {
        await log('error', event.message)
      }
    }
  } catch (error) {
    return errorResult(error instanceof Error ? error.message : String(error))
  }

  return summarize(events, opts)
}

function summarize(events: RunEvent[], opts: StreamOptions) {
  const result = events.find((e) => e.type === 'result')
  const spec = events.find((e) => e.type === 'spec')
  const plan = events.find((e) => e.type === 'plan')
  const sources = events.find((e) => e.type === 'sources')
  const usage = events.find((e) => e.type === 'usage')
  const errorEvent = events.find((e) => e.type === 'error')

  const structured: Record<string, unknown> = {}
  const lines: string[] = []

  if (plan?.type === 'plan') {
    lines.push(`Plan: ${plan.plan.summary}`)
    structured.plan = plan.plan
  }
  if (opts.includeSpec && spec?.type === 'spec') {
    lines.push(`Spec: ${spec.spec.target.length + 1} endpoints`)
    structured.spec = spec.spec
  }
  if (sources?.type === 'sources') {
    structured.sources = sources.sources
    const official = sources.sources.filter((s) => s.official).length
    lines.push(`Sources: ${sources.sources.length} pages (${official} official)`)
  }
  if (result?.type === 'result') {
    const r = result
    lines.push(
      `Result: ${r.ok ? 'green' : 'red'} after ${r.attempts} attempt${r.attempts > 1 ? 's' : ''}` +
        (r.report ? ` (${r.report.passed}/${r.report.total} tests, typecheck ${r.report.typecheckOk ? 'ok' : 'failed'})` : ''),
    )
    structured.ok = r.ok
    structured.attempts = r.attempts
    if (r.report) structured.report = r.report
    if (opts.includeFiles) structured.files = r.files
  }
  if (usage?.type === 'usage') {
    const totalCost = usage.usage.reduce((s, u) => s + u.costUsd, 0)
    lines.push(`Cost: $${totalCost.toFixed(4)} across ${usage.usage.length} model call(s)`)
    structured.usage = usage.usage
  }
  if (errorEvent?.type === 'error') {
    lines.push(`Error: ${errorEvent.message}`)
    return {
      content: [{ type: 'text' as const, text: lines.join('\n') }],
      isError: true,
      structuredContent: structured,
    }
  }

  return {
    content: [{ type: 'text' as const, text: lines.join('\n') || 'Done.' }],
    structuredContent: structured,
  } as const as { content: { type: 'text'; text: string }[]; structuredContent: Record<string, unknown> }
}

function errorResult(message: string) {
  return {
    content: [{ type: 'text' as const, text: `Error: ${message}` }],
    isError: true,
  }
}

async function main() {
  const transport = new StdioServerTransport()
  await server.connect(transport)
  process.stderr.write(`patchbay MCP server v${VERSION} ready on stdio\n`)
}

main().catch((error) => {
  process.stderr.write(`patchbay MCP fatal: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`)
  process.exit(1)
})
