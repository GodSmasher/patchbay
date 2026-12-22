import type { Check, CheckOutput } from '../types'

/**
 * JWT-ALG-001: the server accepted a forged JWT whose header declares
 * `{"alg":"none"}` and whose signature segment is empty. This is the
 * classic unsigned-JWT bypass (CVE-2015-9235 class), which re-surfaces
 * every few years in libraries whose default verifier honors the token's
 * self-declared algorithm instead of pinning one.
 *
 * MCP's authorization spec (2025-06-18, retained 2026-07-28) requires
 * resource servers to validate bearer tokens per RFC 9068. Section 4 of
 * RFC 9068 mandates that verifiers reject tokens whose alg does not
 * match a server-configured allowlist. An alg=none token slipping
 * through means ANY anonymous caller can mint a valid-looking bearer
 * for any subject.
 *
 * Fires critical when the probe POSTed tools/list with a forged alg=none
 * bearer and got 2xx with a real tools/list envelope back. Silent when
 * the probe was skipped, the server was public, or the response was
 * rejected (401/403) — which is the correct behavior.
 */
export const METADATA = {
  id: 'JWT-ALG-001',
  category: 'OAuth',
  primarySource: 'RFC 9068 §4 (JWT Profile for OAuth 2.0 Access Tokens) + CVE-2015-9235 class',
  confidence: 'HIGH',
  published: true,
} as const

export const jwtAlg001: Check = {
  id: 'JWT-ALG-001',
  severity: 'critical',
  title: 'Server accepts JWT with alg=none (forged unsigned bearer)',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.jwtAlgNone || !r.jwtAlgNone.attempted) return []

    const p = r.jwtAlgNone

    if (p.outcome === 'rejected') return []
    if (p.outcome === 'notApplicable') return []

    if (p.outcome === 'accepted') {
      return [
        {
          id: 'JWT-ALG-001',
          severity: 'critical',
          confidence: 'high',
          title: 'Server accepts JWT with alg=none (forged unsigned bearer)',
          evidence: `tools/list at ${r.url} was accepted (HTTP ${p.httpStatus}) using a bearer token whose JWT header declares {"alg":"none"} and whose signature segment is empty. Per RFC 9068 Section 4, a resource server must reject tokens whose alg does not match a server-configured allowlist; "none" is never a valid alg for an access token. Any anonymous caller can mint a bearer for any subject.`,
          fix: 'Configure the JWT verifier with an explicit algorithm allowlist that excludes "none" (e.g. {algorithms: ["RS256"]} for most IdPs). Reject any token whose header.alg is not in that list before any payload inspection. Verify by replaying the probe: `curl -H "Authorization: Bearer <alg=none-token>" <endpoint>` must return 401.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/jwt-alg-001',
        },
      ]
    }

    return [
      {
        id: 'JWT-ALG-001',
        severity: 'info',
        confidence: 'low',
        title: 'alg=none JWT probe inconclusive',
        evidence: `tools/list with an alg=none forged bearer returned ${p.httpStatus ?? 'no response'}${p.reason ? ` (${p.reason})` : ''}. Cannot tell whether the server enforces alg validation.`,
        fix: 'Retry the probe when the server is reachable.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/jwt-alg-001',
      },
    ]
  },
}
