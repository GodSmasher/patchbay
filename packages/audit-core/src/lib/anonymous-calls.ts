import type { RemoteProbe } from '../types'

/**
 * What the scan actually observed about calling tools without credentials.
 *
 * tools/list answering anonymously says nothing about tools/call: many
 * servers publish the catalog for discovery and ask for a token only when
 * a tool is invoked. Checks must not write "anonymous tool calls succeed"
 * unless a call was made and came back with a result.
 *
 * - `succeeded`    a tool was called without credentials and returned a
 *                  result that is not an error
 * - `refused`      every attempted call was turned away for missing
 *                  authentication (HTTP 401/403 or an auth-shaped tool error)
 * - `inconclusive` calls were attempted but failed for another reason
 *                  (region gate, rate limit, missing input), so they do not
 *                  show whether authentication is enforced
 * - `not-tested`   no tool was called (the default: --probe-tool-calls is
 *                  opt-in)
 */
export type AnonymousCallEvidence = 'succeeded' | 'refused' | 'inconclusive' | 'not-tested'

const AUTH_ERROR_RE = /\b(unauthori[sz]ed|unauthenticated|not authenticated|authentication (?:is )?required|auth(?:orization)? required|missing (?:bearer |access |api )?(?:token|key|credentials)|invalid (?:bearer |access )?token|sign[- ]?in required|login required|please (?:sign|log) in|forbidden|access denied)\b/i

export function anonymousCallEvidence(r: Pick<RemoteProbe, 'tools' | 'userAuthHeaderUsed'>): AnonymousCallEvidence {
  // A probe made with the user's own credentials is not anonymous.
  if (r.userAuthHeaderUsed) return 'not-tested'
  const attempted = r.tools.filter((t) => t.callProbe?.attempted)
  if (attempted.length === 0) return 'not-tested'
  let refused = 0
  for (const t of attempted) {
    const p = t.callProbe!
    if (p.outcome === 'ok') return 'succeeded'
    if (p.outcome === 'error' && /^HTTP 40[13]\b/.test(p.reason ?? '')) { refused++; continue }
    if (p.outcome === 'tool-error') {
      const text = (p.content ?? []).map((c) => c.text ?? '').join(' ')
      if (AUTH_ERROR_RE.test(text)) refused++
    }
  }
  return refused === attempted.length ? 'refused' : 'inconclusive'
}

/** True when the server publishes OAuth metadata that names an authorization server. */
export function advertisesOAuth(r: Pick<RemoteProbe, 'oauthAuthServer' | 'oauthProtectedResource'>): boolean {
  if (r.oauthAuthServer) return true
  const servers = (r.oauthProtectedResource as { authorization_servers?: unknown } | undefined)?.authorization_servers
  return Array.isArray(servers) && servers.length > 0
}

/**
 * Sentence for findings on a server that advertises OAuth while tools/list
 * answers without credentials. Says only what was observed.
 */
export function optionalOAuthNote(r: Pick<RemoteProbe, 'tools' | 'userAuthHeaderUsed'>): string {
  switch (anonymousCallEvidence(r)) {
    case 'succeeded':
      return 'OAuth is advertised but not enforced: a tool call without credentials returned a result.'
    case 'refused':
      return 'OAuth is advertised and tools/list answers without credentials, but tool calls without credentials were refused.'
    case 'inconclusive':
      return 'OAuth is advertised and tools/list answers without credentials. Tool calls without credentials failed for a reason unrelated to authentication, so enforcement on tools/call is not established.'
    default:
      return 'OAuth is advertised and tools/list answers without credentials. No tool was called, so enforcement on tools/call was not tested.'
  }
}
