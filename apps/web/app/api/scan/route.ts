import { NextResponse } from 'next/server'
import { auditTarget, scoreReport, letterGrade, publicAddressGuard, reportCoverage } from '@patchbay-nebius/audit-core'
import { kv } from '@vercel/kv'
import { saveReport, shortId, type StoredReport } from '@/lib/report-store'
import { saveLead } from '@/lib/lead-store'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

/**
 * POST /api/scan
 *
 * Body: { url: string, email?: string }
 *
 * Runs auditTarget() server-side against the URL, stores the resulting
 * report so it can be viewed at /report/<id>, and (if email provided)
 * captures a lead for the Jan 2027 hosted-monitoring launch.
 *
 * No auth. Rate-limited per IP so we are not weaponised as a DDoS reflector.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const RATE_WINDOW_SECONDS = 60
const RATE_LIMIT = 5

function kvAvailable(): boolean {
  return Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN)
}

async function rateLimited(ip: string): Promise<boolean> {
  if (!kvAvailable()) return false
  const key = `patchbay:scan:rate:${ip}`
  const n = await kv.incr(key)
  if (n === 1) await kv.expire(key, RATE_WINDOW_SECONDS)
  return n > RATE_LIMIT
}

export async function POST(request: Request): Promise<Response> {
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    request.headers.get('x-real-ip') ??
    'unknown'

  if (await rateLimited(ip)) {
    return NextResponse.json(
      { error: 'rate limit exceeded, try again in a minute' },
      { status: 429 },
    )
  }

  let body: { url?: string; email?: string; authHeader?: { name?: string; value?: string } }
  try {
    body = (await request.json()) as { url?: string; email?: string; authHeader?: { name?: string; value?: string } }
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 })
  }

  const url = (body.url ?? '').trim()
  const email = (body.email ?? '').trim()

  if (!/^https:\/\/[^\s]+$/i.test(url)) {
    return NextResponse.json(
      { error: 'url must start with https://' },
      { status: 400 },
    )
  }

  if (email && !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'email looks invalid' }, { status: 400 })
  }

  // Optional custom auth header for servers whose MCP needs non-Bearer
  // credentials (x-api-key, Authorization: Token XYZ). We validate the
  // header name shape per RFC 7230 §3.2.6, refuse line-folding in the
  // value so operators cannot inject extra headers, and cap the lengths
  // so the endpoint can't be abused as a DoS reflector with oversized
  // headers. No legitimate auth header is anywhere near these caps.
  // Scanner sends this verbatim on every probe request; see
  // packages/audit-core authHeader.
  const AUTH_HEADER_NAME_MAX = 64
  const AUTH_HEADER_VALUE_MAX = 4096
  let authHeader: { name: string; value: string } | undefined
  if (body.authHeader && (body.authHeader.name || body.authHeader.value)) {
    const name = (body.authHeader.name ?? '').trim()
    const value = (body.authHeader.value ?? '').trim()
    if (!name || !value) {
      return NextResponse.json({ error: 'authHeader needs both name and value' }, { status: 400 })
    }
    if (name.length > AUTH_HEADER_NAME_MAX) {
      return NextResponse.json({ error: `authHeader.name must be ${AUTH_HEADER_NAME_MAX} characters or fewer` }, { status: 400 })
    }
    if (value.length > AUTH_HEADER_VALUE_MAX) {
      return NextResponse.json({ error: `authHeader.value must be ${AUTH_HEADER_VALUE_MAX} characters or fewer` }, { status: 400 })
    }
    if (!/^[A-Za-z0-9!#$%&'*+\-.^_`|~]+$/.test(name)) {
      return NextResponse.json({ error: 'authHeader.name must be an HTTP header token' }, { status: 400 })
    }
    if (/[\r\n]/.test(value)) {
      return NextResponse.json({ error: 'authHeader.value must not contain newlines' }, { status: 400 })
    }
    authHeader = { name, value }
  }

  // This endpoint scans on behalf of anyone, from our own network. Refuse
  // internal addresses for the typed URL here, and hand the same guard to
  // the scanner so it also applies to every redirect hop and to the
  // addresses the target's metadata names (token, registration, JWKS).
  const guard = publicAddressGuard()
  let refused: string | null
  try {
    refused = await guard(new URL(url))
  } catch {
    refused = 'that is not a valid URL'
  }
  if (refused) {
    return NextResponse.json({ error: `this address cannot be scanned: ${refused}` }, { status: 400 })
  }

  let report
  try {
    report = await auditTarget(url, { timeoutMs: 8000, authHeader, urlGuard: guard })
  } catch (e) {
    return NextResponse.json(
      { error: `scan failed: ${(e as Error).message}` },
      { status: 502 },
    )
  }

  // Short-circuit for hosts that aren't actually MCP servers. An empty
  // finding set against a non-MCP URL would otherwise score 100 and
  // return A+ — misleading for anyone who typed the wrong URL (bug
  // reported by adam@trigger.tools, 2026-11-28). No stored report, no
  // badge, UI shows "Inconclusive" instead.
  const remote = report.snapshot?.remote
  const reachable = !!remote?.reachable
  if (!reachable) {
    return NextResponse.json({
      reachable: false,
      target: url,
      hint: 'No MCP server responded at this URL. Double-check the scheme, host and path. MCP endpoints usually end with /mcp.',
    })
  }

  const raw = JSON.stringify(report)
  const id = shortId(raw)
  const stored: StoredReport = {
    id,
    target: report.target,
    summary: report.summary,
    storedAt: new Date().toISOString(),
    body: report,
    source: 'scan',
  }
  await saveReport(stored)

  const num = scoreReport(report)
  const grade = letterGrade(num)

  // Top-3 source-confirmed findings for the /audit landing's inline report.
  // Severity order: critical < high < medium < low < info. Only
  // source-confirmed slips through the gate — never promote a potential-fp
  // to a landing-page preview.
  const sevOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }
  const topFindings = [...report.findings]
    .filter((f) => f.verification === 'source-confirmed')
    .sort((a, b) => (sevOrder[a.severity] ?? 99) - (sevOrder[b.severity] ?? 99))
    .slice(0, 3)
    .map((f) => ({ id: f.id, severity: f.severity, title: f.title, docsUrl: f.docsUrl }))

  if (email) {
    await saveLead({
      email,
      target: url,
      reportId: id,
      grade,
      score: num,
      source: 'web-scan',
      capturedAt: new Date().toISOString(),
      userAgent: request.headers.get('user-agent') ?? undefined,
      ip,
    })
  }

  const base = process.env.NEXT_PUBLIC_BASE_URL ?? 'https://patchbay-mcp.dev'
  return NextResponse.json({
    id,
    url: `${base}/report/${id}`,
    reachable: true,
    grade,
    score: num,
    // What the scan did not see (for example a tool list closed without
    // credentials). The grade covers only what was checked.
    notChecked: reportCoverage(report).notChecked,
    findings: report.summary,
    topFindings,
    userAuthHeaderUsed: report.snapshot?.remote?.userAuthHeaderUsed === true,
  })
}
