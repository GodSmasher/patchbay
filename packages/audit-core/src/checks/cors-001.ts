import type { Check, CheckOutput } from '../types'

/**
 * CORS-001: CORS misconfiguration patterns that HEADERS-001.11 does not
 * cover. HEADERS-001.11 catches the single highest-severity CORS bug —
 * Access-Control-Allow-Origin: * paired with Credentials: true. This
 * check surfaces the next-worst patterns:
 *
 * 1. `Access-Control-Allow-Origin: null` — the "null" origin is used
 *    by sandboxed iframes and some file:// contexts, and any attacker
 *    page can produce it. A server that echoes it back is treating a
 *    forgeable identifier as a trusted origin.
 *
 * 2. `Access-Control-Allow-Headers: *` paired with
 *    `Access-Control-Allow-Credentials: true`. CORS "*" in the
 *    request-headers list behaves like the Origin wildcard: with
 *    credentials, browsers reject at pre-flight time, but it is a
 *    clear signal of a misconfigured allow-everything policy.
 *
 * 3. `Access-Control-Allow-Methods: *` paired with Credentials: true.
 *    Same shape as #2, different header.
 *
 * All three ship as separate findings so an operator can fix each
 * independently. Severity is high (not critical) because browsers
 * refuse to actually honor these combinations today, so there is no
 * direct auth-bypass at request time; the signal is of an incoherent
 * policy that will trip the first time someone lifts "credentials"
 * off. Confidence high: these are value-match reads of headers.
 */
export const METADATA = {
  id: 'CORS-001',
  category: 'Transport / Headers',
  primarySource: 'Fetch standard CORS section + browser pre-flight semantics',
  confidence: 'HIGH',
  published: true,
} as const

export const cors001: Check = {
  id: 'CORS-001',
  severity: 'high',
  title: 'CORS policy misconfigured',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.reachable || !r.responseHeaders) return []
    const h = r.responseHeaders

    const findings: CheckOutput[] = []
    const origin = h['access-control-allow-origin']
    const creds = (h['access-control-allow-credentials'] ?? '').toLowerCase() === 'true'
    const allowHeaders = h['access-control-allow-headers']
    const allowMethods = h['access-control-allow-methods']

    if (origin === 'null') {
      findings.push({
        id: 'CORS-001',
        severity: 'high',
        confidence: 'high',
        title: 'CORS Access-Control-Allow-Origin: null (sandbox-bypass)',
        evidence: `At ${r.url}: Access-Control-Allow-Origin is "null". The null origin is produced by sandboxed iframes, data: URLs and some file:// contexts, which any attacker page can craft. A server that echoes it back is treating a forgeable identifier as a trusted origin.`,
        fix: 'Do not echo `null` back as an allowed origin. Keep an explicit allowlist of real origins and return "Access-Control-Allow-Origin: <that-origin>" only when the Origin header matches one of them.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/cors-001',
      })
    }

    if (creds && allowHeaders && allowHeaders.trim() === '*') {
      findings.push({
        id: 'CORS-001',
        severity: 'high',
        confidence: 'high',
        title: 'CORS wildcard headers with credentials',
        evidence: `At ${r.url}: Access-Control-Allow-Headers is "*" and Access-Control-Allow-Credentials is "true". Browsers reject the combination at pre-flight, so it ships broken. More importantly it is the shape of an "allow everything" policy — the first operator who drops the credentials requirement opens the surface to any origin.`,
        fix: 'Enumerate the request headers you actually accept (content-type, authorization, mcp-session-id, ...) instead of wildcarding. If this endpoint is truly public, remove the credentials header instead.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/cors-001',
      })
    }

    if (creds && allowMethods && allowMethods.trim() === '*') {
      findings.push({
        id: 'CORS-001',
        severity: 'high',
        confidence: 'high',
        title: 'CORS wildcard methods with credentials',
        evidence: `At ${r.url}: Access-Control-Allow-Methods is "*" and Access-Control-Allow-Credentials is "true". Browsers reject the combination at pre-flight, so it ships broken, and it signals an incoherent CORS policy. Methods must be enumerated when credentials are allowed.`,
        fix: 'List the HTTP methods you actually accept (POST, OPTIONS, GET for SSE) explicitly. If this endpoint is truly public, remove the credentials header instead.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/cors-001',
      })
    }

    return findings
  },
}
