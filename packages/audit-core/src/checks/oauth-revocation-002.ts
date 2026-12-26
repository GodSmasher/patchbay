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

// Mini public-suffix list: the common multi-label suffixes that real
// OAuth deployments actually use. Not every PSL entry; just enough to
// stop last-2-labels from folding "foo.co.uk" and "bar.co.uk" into the
// same registrable domain. Keep ordered: longest match wins.
const MULTI_LABEL_SUFFIXES = new Set<string>([
  'co.uk', 'org.uk', 'me.uk', 'ac.uk', 'gov.uk', 'nhs.uk', 'ltd.uk', 'plc.uk',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'ad.jp', 'ed.jp', 'gr.jp', 'lg.jp',
  'co.kr', 'or.kr', 'ne.kr', 'go.kr', 'ac.kr',
  'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au', 'asn.au',
  'com.br', 'net.br', 'org.br', 'gov.br', 'edu.br',
  'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
  'com.hk', 'net.hk', 'org.hk', 'edu.hk', 'gov.hk',
  'com.tw', 'net.tw', 'org.tw', 'edu.tw', 'gov.tw',
  'com.sg', 'net.sg', 'org.sg', 'edu.sg', 'gov.sg',
  'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.ve',
  'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in',
  'co.nz', 'net.nz', 'org.nz', 'govt.nz', 'ac.nz',
  'co.za', 'org.za', 'gov.za', 'ac.za',
  'co.il', 'org.il', 'gov.il', 'ac.il',
  'com.tr', 'org.tr', 'gov.tr', 'edu.tr',
  'com.ua', 'co.ua',
  'co.id', 'ac.id', 'or.id', 'go.id',
  'co.th', 'ac.th', 'or.th', 'go.th',
  'co.ke', 'or.ke', 'ac.ke', 'go.ke',
  'com.ph', 'net.ph', 'org.ph',
  'com.my', 'net.my', 'org.my', 'edu.my', 'gov.my',
  'com.vn', 'net.vn', 'org.vn', 'edu.vn', 'gov.vn',
  'co.ve', 'co.ma', 'co.ao',
  // Hosting providers whose subdomains are often one tenant each.
  'herokuapp.com', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev',
  'github.io', 'gitlab.io', 'onrender.com', 'fly.dev', 'railway.app',
  'azurewebsites.net', 'cloudfunctions.net', 'appspot.com', 'run.app',
  'amazonaws.com', 'elasticbeanstalk.com',
])

function registrableDomain(host: string): string {
  const parts = host.split('.')
  if (parts.length < 2) return host
  // Try the last-3-label suffix first (e.g. for "com.br" we need the label
  // in front of it: "foo.com.br" is the registrable domain, not "com.br").
  if (parts.length >= 3) {
    const twoLabel = parts.slice(-2).join('.')
    if (MULTI_LABEL_SUFFIXES.has(twoLabel)) {
      return parts.slice(-3).join('.')
    }
  }
  return parts.slice(-2).join('.')
}

function sameRegistrableHost(a: string, b: string): boolean {
  if (a === b) return true
  return registrableDomain(a) === registrableDomain(b)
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
    // A server that declares "none" as its only token-endpoint auth method
    // and has no client_credentials grant has public clients only (the usual
    // MCP shape: authorization code with PKCE). RFC 7009 Section 2.1 asks for
    // client authentication from confidential clients; for public clients a
    // revocation endpoint without it is the correct behaviour.
    const tokenMethods = Array.isArray(as.token_endpoint_auth_methods_supported)
      ? (as.token_endpoint_auth_methods_supported as unknown[]).filter((m): m is string => typeof m === 'string')
      : []
    const publicClientsOnly =
      tokenMethods.length > 0 &&
      tokenMethods.every((m) => m.toLowerCase() === 'none') &&
      !grants.includes('client_credentials')
    if (nonNone.length === 0 && hasConfidentialGrant && !publicClientsOnly) {
      flaws.push({
        kind: 'unauth-revocation',
        detail:
          `unauthenticated revocation: revocation_endpoint_auth_methods_supported = ['none'] ` +
          `but the server also serves confidential clients (grant_types_supported: ${grants.join(', ')}; ` +
          `token_endpoint_auth_methods_supported: ${tokenMethods.length ? tokenMethods.join(', ') : 'not declared, default client_secret_basic'}); ` +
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
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/oauth-revocation-002',
      },
    ]
  },
}

export { analyseAs, hostOf, sameRegistrableHost, registrableDomain }
