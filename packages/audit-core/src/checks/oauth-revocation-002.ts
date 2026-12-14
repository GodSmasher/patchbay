import type { Check, CheckOutput } from '../types'

/**
 * OAUTH-REVOCATION-002: the AS declares a revocation_endpoint but
 * declares it badly.
 *
 * OR-001 fires when an AS mints refresh tokens and has NO revocation
 * endpoint at all. OR-002 extends that surface to the next class of
 * failures: the endpoint is declared but at a location that either
 * breaks the RFC or gives the client no path to use it safely.
 *
 * Three independent findings (reported together as at most one
 * OR-002 finding whose evidence names each that applies):
 *
 *   A) revocation_endpoint is http://, not https://. RFC 7009 §4.1
 *      requires TLS, since the endpoint receives tokens in the body.
 *   B) revocation_endpoint host differs from the issuer host. This
 *      is allowed by the spec (the AS can delegate), but combined
 *      with no revocation_endpoint_auth_methods_supported it means a
 *      client has no way to prove it owns the token, so any caller
 *      can revoke any token it guesses — a denial-of-service vector.
 *      We fire only when both hold: cross-host AND no methods listed.
 *   C) revocation_endpoint_auth_methods_supported contains "none"
 *      (unauthenticated revocation). RFC 7009 §2.1 lets a public
 *      client revoke without credentials, but a server supporting
 *      "none" for ALL clients means anyone who learns a token can
 *      revoke it, including attackers. Fires when "none" is the
 *      only or primary method AND grant_types_supported includes
 *      a confidential-client grant (client_credentials,
 *      authorization_code without PKCE, etc.).
 *
 * Severity: medium. The server minted real tokens, and the path to
 * revoke them is broken in one of the three ways above. Confidence:
 * high for (A); medium for (B) and (C) (the spec itself allows them
 * in theory, we flag the operator-visible shape that causes outages).
 */

export const METADATA = {
  id: 'OAUTH-REVOCATION-002',
  category: 'OAuth',
  primarySource: 'RFC 7009 §2.1 + §4.1 (revocation endpoint posture)',
  confidence: 'HIGH',
  published: true,
} as const

interface Flaw {
  kind: 'http' | 'cross-host-no-auth-methods' | 'unauth-revocation'
  detail: string
}

function hostOf(u: string): string | null {
  try {
    return new URL(u).hostname.toLowerCase()
  } catch {
    return null
  }
}

function sameRegistrableHost(a: string, b: string): boolean {
  if (a === b) return true
  // Treat as same if one is a subdomain of the other's registrable root
  // (approximate: strip up to the last two labels).
  const last = (h: string): string => {
    const parts = h.split('.')
    return parts.slice(-2).join('.')
  }
  return last(a) === last(b)
}

function analyseAs(as: Record<string, unknown>): Flaw[] {
  const flaws: Flaw[] = []
  const rev = typeof as.revocation_endpoint === 'string' ? (as.revocation_endpoint as string) : null
  if (!rev) return flaws

  if (rev.startsWith('http://')) {
    flaws.push({
      kind: 'http',
      detail: `revocation_endpoint = ${rev} (plaintext HTTP; RFC 7009 §4.1 requires TLS)`,
    })
  }

  const revHost = hostOf(rev)
  const issuer = typeof as.issuer === 'string' ? (as.issuer as string) : null
  const issuerHost = issuer ? hostOf(issuer) : null
  const authMethods = Array.isArray(as.revocation_endpoint_auth_methods_supported)
    ? (as.revocation_endpoint_auth_methods_supported as unknown[]).filter((m): m is string => typeof m === 'string')
    : null

  if (revHost && issuerHost && !sameRegistrableHost(revHost, issuerHost)) {
    if (!authMethods || authMethods.length === 0) {
      flaws.push({
        kind: 'cross-host-no-auth-methods',
        detail:
          `cross-host revocation_endpoint: host '${revHost}' differs from issuer host '${issuerHost}', ` +
          `revocation_endpoint_auth_methods_supported is not declared, so the client has no auth contract`,
      })
    }
  }

  if (authMethods && authMethods.length > 0) {
    const nonNone = authMethods.filter((m) => m.toLowerCase() !== 'none')
    const grants = Array.isArray(as.grant_types_supported)
      ? (as.grant_types_supported as unknown[]).filter((g): g is string => typeof g === 'string')
      : []
    const hasConfidentialGrant = grants.some((g) =>
      g === 'client_credentials' || g === 'authorization_code' || g === 'refresh_token',
    )
    if (nonNone.length === 0 && hasConfidentialGrant) {
      flaws.push({
        kind: 'unauth-revocation',
        detail:
          `unauthenticated revocation: revocation_endpoint_auth_methods_supported = ['none'] ` +
          `but grant_types_supported includes a confidential-client grant (${grants.join(', ')}); ` +
          `any caller holding a token can revoke it`,
      })
    }
  }

  return flaws
}

function severityFor(flaws: Flaw[]): 'high' | 'medium' {
  return flaws.some((f) => f.kind === 'http') ? 'high' : 'medium'
}

export const oauthRevocation002: Check = {
  id: 'OAUTH-REVOCATION-002',
  severity: 'medium',
  title: 'AS revocation_endpoint is declared but is HTTP, cross-host-unauth, or allows unauthenticated revocation',
  run: (snapshot): CheckOutput[] => {
    const probe = snapshot.remote
    if (!probe || !probe.reachable) return []
    const as = probe.oauthAuthServer
    if (!as || typeof as !== 'object') return []

    const flaws = analyseAs(as)
    if (flaws.length === 0) return []

    const details = flaws.map((f) => `- ${f.detail}`).join('\n')
    return [
      {
        id: 'OAUTH-REVOCATION-002',
        severity: severityFor(flaws),
        confidence: 'high',
        title: 'AS revocation_endpoint declared but posture violates RFC 7009',
        evidence: `Authorization server metadata reports:\n${details}`,
        fix:
          'For each flaw: (A) switch the revocation_endpoint to HTTPS (RFC 7009 §4.1 is mandatory). ' +
          '(B) Host the revocation_endpoint under the same registrable domain as the issuer, or if ' +
          'you must delegate, declare revocation_endpoint_auth_methods_supported explicitly so a ' +
          'client knows how to authenticate. (C) Remove "none" from ' +
          'revocation_endpoint_auth_methods_supported when any supported grant is confidential; ' +
          'require client_secret_basic, client_secret_post, or private_key_jwt instead.',
        docsUrl: 'https://patchbay-mcp.dev/docs/oauth-revocation-002',
      },
    ]
  },
}

export { analyseAs, hostOf, sameRegistrableHost }
