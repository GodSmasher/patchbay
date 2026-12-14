import type { Check, CheckOutput } from '../types'

/**
 * CACHE-001: a response that is credentials-adjacent carries no
 * `Cache-Control: no-store` directive.
 *
 * RFC 6749 §5.1 (OAuth 2.0): "The authorization server MUST include
 * the HTTP `Cache-Control` response header field with a value of
 * `no-store` in any response containing tokens, credentials, or
 * other sensitive information." MCP's own authorization spec inherits
 * this. Without `no-store`, any shared proxy or user-agent cache on
 * the path can retain the credential response.
 *
 * This check is deliberately conservative. We fire only when the
 * captured response carries credentials-adjacent signals:
 *   - a `WWW-Authenticate: Bearer` challenge (401 path), or
 *   - an OAuth authorization server metadata body (oauthAuthServer is
 *     populated), or
 *   - an OAuth protected-resource metadata body (oauthProtectedResource
 *     populated), or
 *   - the server requires authentication (authRequired=true) — the
 *     captured responseHeaders came from an auth-gated handshake, so
 *     the response is handling credentials even if the specific signal
 *     (401 challenge, metadata body) was not captured.
 * If none of those apply, the response is not credentials-adjacent and
 * we stay silent. This keeps CACHE-001 orthogonal to HEADERS-001
 * (which looks at general-purpose cache posture, not token handling).
 *
 * Severity: low. Confidence: high. Verification: runtime-verified.
 */

export const METADATA = {
  id: 'CACHE-001',
  category: 'MCP',
  primarySource: 'RFC 6749 §5.1 + MCP authorization spec',
  confidence: 'HIGH',
  published: true,
} as const

function isNoStore(cacheControl: string | undefined): boolean {
  if (!cacheControl) return false
  const tokens = cacheControl
    .toLowerCase()
    .split(',')
    .map((t) => t.trim())
  return tokens.includes('no-store')
}

function isCredentialAdjacent(probe: {
  invalidTokenWwwAuthenticate?: string
  oauthAuthServer?: Record<string, unknown>
  oauthProtectedResource?: Record<string, unknown>
  responseHeaders?: Record<string, string>
  authRequired?: boolean
}): { yes: true; signal: string } | { yes: false } {
  const www = probe.responseHeaders?.['www-authenticate'] ?? probe.invalidTokenWwwAuthenticate
  if (www && /\bbearer\b/i.test(www)) {
    return { yes: true, signal: `WWW-Authenticate: ${www.slice(0, 60)}` }
  }
  if (probe.oauthAuthServer && Object.keys(probe.oauthAuthServer).length > 0) {
    return { yes: true, signal: 'oauthAuthServer metadata captured' }
  }
  if (probe.oauthProtectedResource && Object.keys(probe.oauthProtectedResource).length > 0) {
    return { yes: true, signal: 'oauthProtectedResource metadata captured' }
  }
  // Fallback: the handshake required auth, but the probe did not capture
  // a specific Bearer challenge or OAuth metadata body. If the server
  // declared a NON-Bearer scheme (Basic, Digest, Negotiate, ...), it is
  // explicitly out of OAuth scope so we stay silent. If no scheme is
  // declared at all, MCP auth is OAuth-flavored by spec, so treat it as
  // credential-adjacent.
  if (probe.authRequired === true) {
    if (!www) {
      return { yes: true, signal: 'authRequired=true (handshake was auth-gated, no scheme declared)' }
    }
  }
  return { yes: false }
}

export const cache001: Check = {
  id: 'CACHE-001',
  severity: 'low',
  title: 'Credential-adjacent response is missing Cache-Control: no-store (RFC 6749 §5.1)',
  run: (snapshot): CheckOutput[] => {
    const probe = snapshot.remote
    if (!probe || !probe.reachable) return []
    const headers = probe.responseHeaders
    if (!headers) return []

    const adjacency = isCredentialAdjacent(probe)
    if (!adjacency.yes) return []

    const cacheControl = headers['cache-control']
    if (isNoStore(cacheControl)) return []

    return [
      {
        id: 'CACHE-001',
        severity: 'low',
        confidence: 'high',
        title: 'Credential-adjacent response missing Cache-Control: no-store',
        evidence:
          `Response is credentials-adjacent (${adjacency.signal}) but Cache-Control ` +
          `is ${cacheControl ? JSON.stringify(cacheControl) : 'absent'}. ` +
          `RFC 6749 §5.1 requires "no-store" on token and credential responses.`,
        fix:
          'Set `Cache-Control: no-store` (and optionally `Pragma: no-cache` for HTTP/1.0 ' +
          'intermediaries) on every response that carries, challenges for, or describes ' +
          'credentials. This covers the 401 with WWW-Authenticate, /.well-known/oauth-* ' +
          'metadata bodies, token and introspection responses. One-liner in every mainstream ' +
          'framework (Express: res.set("Cache-Control", "no-store"); FastAPI: Response(headers={"Cache-Control":"no-store"})).',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/cache-001',
      },
    ]
  },
}

// Helper exports for tests.
export { isNoStore, isCredentialAdjacent }
