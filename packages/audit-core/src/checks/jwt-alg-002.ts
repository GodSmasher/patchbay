import type { Check, CheckOutput } from '../types'

/**
 * JWT-ALG-002: HS/RS algorithm confusion. The server advertises an RSA
 * signing key via /.well-known/oauth-authorization-server -> jwks_uri,
 * but its JWT verifier does not pin the algorithm per key. A buggy
 * verifier calls HMAC-SHA256(publicKey, signingInput) and accepts the
 * match, because the public key bytes are being used as the HMAC secret.
 *
 * Classic key-confusion attack: CVE-2016-5431 (python-jose), repeatedly
 * rediscovered — Auth0 2019, node-jsonwebtoken pre-9 defaults, and
 * countless downstream libraries whose "verify" method still honors
 * header.alg as source of truth.
 *
 * MCP's authorization spec (2025-06-18) requires RFC 9068 resource
 * server validation, which includes pinning the expected alg per key
 * or per issuer. This check is silent when the probe was not attempted,
 * when the server is public, when no RSA key was published, or when the
 * server correctly rejected the forged HS256 token (401/403).
 */
export const METADATA = {
  id: 'JWT-ALG-002',
  category: 'OAuth',
  primarySource: 'CVE-2016-5431 class + RFC 9068 §4 (JWT Profile — algorithm must be pinned)',
  confidence: 'HIGH',
  published: true,
} as const

export const jwtAlg002: Check = {
  id: 'JWT-ALG-002',
  severity: 'critical',
  title: 'Server accepts HS256 JWT signed with RSA public key (alg confusion)',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.jwtAlgConfusion || !r.jwtAlgConfusion.attempted) return []

    const p = r.jwtAlgConfusion

    if (p.outcome === 'rejected') return []
    if (p.outcome === 'notApplicable') return []
    if (p.outcome === 'skipped') return []

    if (p.outcome === 'accepted') {
      return [
        {
          id: 'JWT-ALG-002',
          severity: 'critical',
          confidence: 'high',
          title: 'Server accepts HS256 JWT signed with RSA public key (alg confusion)',
          evidence: `tools/list at ${r.url} was accepted (HTTP ${p.httpStatus}) with a bearer token whose header declared {"alg":"HS256"${p.kidUsed ? `,"kid":"${p.kidUsed}"` : ''}} and whose signature was computed as HMAC-SHA256(publicKeyPem, header.payload), where publicKeyPem is the RSA public key from ${p.jwksUri ?? 'the AS JWKS endpoint'}. The verifier is not pinning algorithms per key — the public key is being used as the HMAC secret. CVE-2016-5431 class. Anyone who can read the public JWKS can mint valid tokens.`,
          fix: 'Configure the JWT verifier with an explicit algorithm allowlist that matches the key type. For RSA keys published via JWKS, pin {algorithms: ["RS256"]} (never "HS*"). Most libraries ship this as a required option (jsonwebtoken v9+, PyJWT, jose). Verify by replaying the probe: a HS256 token built from your RSA public key must return 401.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/jwt-alg-002',
        },
      ]
    }

    return [
      {
        id: 'JWT-ALG-002',
        severity: 'info',
        confidence: 'low',
        title: 'HS/RS confusion JWT probe inconclusive',
        evidence: `tools/list with a HS256-over-RSA-key forged bearer returned ${p.httpStatus ?? 'no response'}${p.reason ? ` (${p.reason})` : ''}. Cannot tell whether the server pins algorithms per key.`,
        fix: 'Retry the probe when the server and its JWKS endpoint are reachable.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/jwt-alg-002',
      },
    ]
  },
}
