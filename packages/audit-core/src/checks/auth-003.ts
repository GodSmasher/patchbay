import type { Check, CheckOutput } from '../types'
import { optionalOAuthNote } from '../lib/anonymous-calls'
import { authLikelyEnforcedElsewhere, prmDeclaresNoOAuth } from './prm-posture'

/**
 * AUTH-003: PKCE S256 not advertised in authorization-server metadata.
 *
 * Per MCP authorization spec revision 2026-07-28 security-considerations:
 * "If code_challenge_methods_supported is absent, the authorization server
 * does not support PKCE and MCP clients MUST refuse to proceed." Absence of
 * the field is therefore a hard login-block for spec-compliant MCP clients,
 * not a metadata-only annoyance.
 */
/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'AUTH-003',
  category: 'OAuth / PKCE',
  primarySource: 'RFC 7636 + MCP spec §PKCE-required',
  confidence: 'HIGH',
  published: true,
} as const

export const auth003: Check = {
  id: 'AUTH-003',
  severity: 'high',
  title: 'PKCE S256 not advertised in OAuth metadata',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.oauthAuthServer) return []
    // Skip when the server's PRM declares no-OAuth posture (empty
    // authorization_servers + empty bearer_methods_supported per RFC 9728).
    // The AS metadata may still be served for registration-only reasons
    // (e.g. Auth.md anonymous client registration) but PKCE is moot when
    // no authorization flow is advertised at the resource level.
    if (prmDeclaresNoOAuth(r.oauthProtectedResource)) return []
    const meta = r.oauthAuthServer
    const methods = meta.code_challenge_methods_supported
    const list = Array.isArray(methods) ? methods.filter((m): m is string => typeof m === 'string') : []
    if (list.includes('S256')) return []
    // Downgrade when OAuth is advertised but not enforced (authRequired=false
    // and anonymous calls succeed). The spec-compliance gap still matters
    // the moment the operator turns auth on, but today no caller is blocked
    // by this. Grade-FP review Dec 2026.
    const authOptional = r.authRequired === false && !authLikelyEnforcedElsewhere(r)
    const severity = authOptional ? 'medium' : 'high'
    const noteSuffix = authOptional
      ? ' ' + optionalOAuthNote(r) + ' Spec-compliant clients would be blocked once every request needs a token.'
      : ''
    return [
      {
        id: 'AUTH-003',
        severity,
        confidence: 'high',
        title: 'PKCE S256 not advertised in OAuth metadata',
        evidence: `code_challenge_methods_supported = ${list.length ? JSON.stringify(list) : '(missing)'} at ${r.url}. Per MCP authorization spec revision 2026-07-28 security considerations, when this field does not include "S256" the authorization server is treated as not supporting PKCE and spec-compliant MCP clients MUST refuse to proceed.${noteSuffix}`,
        fix: 'Advertise PKCE in /.well-known/oauth-authorization-server with "code_challenge_methods_supported": ["S256"] and enforce S256 server-side on the token endpoint.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-003',
        autofixTemplate: 'oauth21',
      },
    ]
  },
}
