import type { Check, CheckOutput } from '../types'
import { hasHeavyWriteTools, hasWriteTools } from './tool-shapes'

/**
 * RATE-001: the server exposes write-shaped tools but its HTTP response
 * carries no rate-limit telemetry header. Clients and automation
 * cannot back off gracefully; operators cannot prove a scrape attempt
 * was throttled.
 *
 * Checked headers:
 *   - RFC 9110 / draft-ietf-httpapi-ratelimit-headers:
 *       ratelimit, ratelimit-limit, ratelimit-remaining, ratelimit-reset,
 *       ratelimit-policy
 *   - De facto GitHub / Twitter family:
 *       x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset
 *   - 429-partner: retry-after (RFC 7231)
 *
 * Fires low on write servers without any of these present. Silent on
 * read-only servers because a public docs catalog has no state to
 * protect from floods. Confidence: medium — a reverse proxy may strip
 * these headers, and the probe captures one response. Reports this as
 * an observability gap, not a vulnerability.
 */

const RATE_HEADERS = [
  'ratelimit',
  'ratelimit-limit',
  'ratelimit-remaining',
  'ratelimit-reset',
  'ratelimit-policy',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'x-ratelimit-used',
  'x-ratelimit-resource',
  'retry-after',
]

export const METADATA = {
  id: 'RATE-001',
  category: 'Observability / Resilience',
  primarySource: 'draft-ietf-httpapi-ratelimit-headers + GitHub/Twitter de-facto conventions',
  confidence: 'MEDIUM',
  published: true,
} as const

export const rate001: Check = {
  id: 'RATE-001',
  severity: 'low',
  title: 'No rate-limit telemetry header',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.reachable || !r.responseHeaders) return []
    if (r.tools.length === 0) return []
    if (!hasWriteTools(r.tools)) return []

    const present = RATE_HEADERS.filter((h) => h in r.responseHeaders!)
    if (present.length > 0) return []

    const heavy = hasHeavyWriteTools(r.tools)
    const severity = heavy ? 'low' : 'info'
    const scope = heavy
      ? 'at least one heavy-write tool (delete/transfer/post/publish/...)'
      : 'write-shaped scaffolding tools'

    return [
      {
        id: 'RATE-001',
        severity,
        confidence: 'medium',
        title: 'No rate-limit telemetry header',
        evidence: `At ${r.url}: the response carried no rate-limit header (checked: ${RATE_HEADERS.join(', ')}), and the tool list exposes ${scope}. A client that bursts calls has no signal to back off; an operator reviewing logs cannot prove a throttle fired.`,
        fix: 'Emit the standard rate-limit headers on every response: `ratelimit-limit: <N>`, `ratelimit-remaining: <N>`, `ratelimit-reset: <seconds>` (draft-ietf-httpapi-ratelimit-headers). On 429 responses also set `retry-after: <seconds>`. Most reverse proxies and API frameworks ship this as middleware (nginx: `limit_req_zone`; Cloudflare: Rate Limiting rules; Express: `express-rate-limit`).',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/rate-001',
      },
    ]
  },
}
