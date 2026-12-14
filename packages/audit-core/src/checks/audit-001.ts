import type { Check, CheckOutput } from '../types'
import { hasHeavyWriteTools, hasWriteTools } from './tool-shapes'

/**
 * AUDIT-001: the server's HTTP response carries no per-request or per-trace
 * identifier, so the operator cannot correlate a specific tool invocation
 * to anything in their logs post-hoc. MCP08 (Insufficient Logging &
 * Monitoring).
 *
 * The check reads the response headers captured on the first reachable
 * probe response (initialize or auth-required 401 — either works, we just
 * need the server-side response plane to carry *some* identifier). If
 * none of the common trace/request-id headers is present, and the server
 * exposes at least one write-shaped tool, the finding fires.
 *
 * Severity is medium for heavy-write tools (delete/transfer/pay/post/...)
 * and low for scaffolding-only write tools. Silent on read-only servers
 * because there is no destructive action to audit, and silent when any
 * trace header is present (the server at least emits a correlation id).
 *
 * Confidence is medium: a reverse proxy can strip headers and we only
 * see one response. Scanner reports this as an observability gap, not a
 * vulnerability.
 *
 * Fix: emit `x-request-id` (de facto standard) or W3C `traceparent` per
 * request. Most frameworks ship this as middleware.
 */

const TRACE_HEADERS = [
  'x-request-id',
  'request-id',
  'x-correlation-id',
  'x-amzn-requestid',
  'x-amzn-trace-id',
  'x-trace-id',
  'x-b3-traceid',
  'traceparent',
  'tracestate',
  'x-vercel-id',
  'x-azure-ref',
  'cf-ray',
  'x-github-request-id',
  'x-datadog-trace-id',
  'x-cloud-trace-context',
]

export const METADATA = {
  id: 'AUDIT-001',
  category: 'Observability',
  primarySource: 'OWASP MCP Top 10 MCP08 (Insufficient Logging & Monitoring)',
  confidence: 'MEDIUM',
  published: true,
} as const

export const audit001: Check = {
  id: 'AUDIT-001',
  severity: 'medium',
  title: 'No request-id or trace header (tool invocations cannot be audited)',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.reachable) return []
    const headers = r.responseHeaders
    if (!headers) return []
    if (r.tools.length === 0) return []
    if (!hasWriteTools(r.tools)) return []

    const present = TRACE_HEADERS.filter((h) => h in headers)
    if (present.length > 0) return []

    const heavy = hasHeavyWriteTools(r.tools)
    const severity = heavy ? 'medium' : 'low'
    const scope = heavy
      ? 'at least one heavy-write tool (delete/transfer/post/publish/…)'
      : 'at least one write-shaped tool'

    return [
      {
        id: 'AUDIT-001',
        severity,
        confidence: 'medium',
        title: 'No request-id or trace header (tool invocations cannot be audited)',
        evidence: `The server's response carried no request-id, correlation-id or W3C trace header (checked: ${TRACE_HEADERS.join(', ')}), and the tool list includes ${scope}. Without a per-request identifier, operators cannot correlate a specific tool invocation to a log line post-hoc, which blocks incident response and compliance evidence for destructive actions.`,
        fix: 'Emit a per-request identifier on every response. The de facto standard is `x-request-id` (a UUID or hex string); the standards-track choice is W3C `traceparent` (RFC 9411, OpenTelemetry). Most web frameworks ship this as one line of middleware (e.g. Express: `app.use(require("express-request-id")())`; Fastify: `app.register(require("fastify-request-id"))`; Starlette: `app.add_middleware(RequestIDMiddleware)`). Log the same identifier alongside every tool call so a reader can search it after the fact.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/audit-001',
      },
    ]
  },
}
