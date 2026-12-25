import type { Check, CheckOutput } from '../types'

/**
 * IDENTITY-001: authorization-server metadata does not list RFC 8693
 * token exchange in `grant_types_supported`.
 *
 * This is a metadata observation, not a finding about server behaviour.
 * The scanner reads the authorization-server metadata served at
 * /.well-known/oauth-authorization-server and checks one field. It does
 * not call the token endpoint and does not test whether token exchange
 * is implemented, whether a deployment needs it, or how a tools/call
 * identifies the caller.
 *
 * RFC 8414 Section 2 defines `grant_types_supported` as the grant types
 * the authorization server supports. RFC 8693 Section 2.1 assigns token
 * exchange the grant type value
 * `urn:ietf:params:oauth:grant-type:token-exchange`. When that value is
 * absent from the metadata, a client that discovers grants from this
 * field will not see token exchange advertised. When the field itself
 * is absent, RFC 8414 gives a default of authorization_code and
 * implicit, which does not include token exchange.
 *
 * Severity: info. Omitting the grant can be correct for a server that
 * does not offer token exchange. Confidence: low. The metadata read is
 * deterministic, but metadata alone does not show whether the omission
 * matters. Claims about end-user identity, delegation or multi-tenancy
 * need evidence beyond this field and are out of scope for this check.
 *
 * Verification: source-confirmed (static read of AS metadata).
 */
const TOKEN_EXCHANGE_GRANT = 'urn:ietf:params:oauth:grant-type:token-exchange'

/**
 * Methodology metadata: read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'IDENTITY-001',
  category: 'OAuth',
  primarySource: 'RFC 8693 §1.4 token exchange flow + RFC 8414 §2 grant_types_supported',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

export const identity001: Check = {
  id: 'IDENTITY-001',
  severity: 'info',
  title: 'Authorization-server metadata does not list RFC 8693 token exchange',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.oauthAuthServer) return []
    const meta = r.oauthAuthServer
    const grants = meta.grant_types_supported
    const supportsTokenExchange = Array.isArray(grants) && grants.includes(TOKEN_EXCHANGE_GRANT)
    if (supportsTokenExchange) return []
    const observed = Array.isArray(grants)
      ? `lists grant_types_supported as [${grants.join(', ')}]`
      : 'is served without grant_types_supported (RFC 8414 Section 2 gives the field a default of ["authorization_code", "implicit"] when omitted)'
    return [
      {
        id: 'IDENTITY-001',
        severity: 'info',
        confidence: 'low',
        title: 'Authorization-server metadata does not list RFC 8693 token exchange',
        evidence: `${r.url}'s authorization-server metadata ${observed}. It does not include "${TOKEN_EXCHANGE_GRANT}". This is a metadata observation only: the scan did not call the token endpoint and does not show whether token exchange is supported, whether any client needs it, or how tools/call identifies the caller.`,
        fix: `If this authorization server supports RFC 8693 token exchange, add "${TOKEN_EXCHANGE_GRANT}" to grant_types_supported in the metadata so clients that discover grants from that field can see it. If it does not, no change is required.`,
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/identity-001',
      },
    ]
  },
}
