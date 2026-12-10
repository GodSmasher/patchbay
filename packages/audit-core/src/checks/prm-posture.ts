/**
 * Protected Resource Metadata (RFC 9728) posture detection.
 *
 * A server that serves PRM at /.well-known/oauth-protected-resource with
 * an empty or absent `authorization_servers` AND an empty or absent
 * `bearer_methods_supported` is conformant-signalling "no OAuth flow
 * applies here" per the RFC 9728 model: the document describes the
 * protected resource; absence of listed authorization servers means no
 * authorization server issues tokens for this resource.
 *
 * Shipped 2026-11-30 after Sweepless in Seattle replied that AUTH-003
 * (PKCE S256 not advertised) and AUTH-005 (no modern client registration)
 * fired against their server even though their PRM declares
 * `scopes_supported: []`, `bearer_methods_supported: []`, no
 * `authorization_servers`. The scanner was checking discovery-metadata
 * details in isolation without reading PRM's negative-case signal.
 *
 * AUTH-001, AUTH-003, AUTH-005 use this to skip findings that are moot
 * on a server that doesn't run an OAuth flow.
 */
export function prmDeclaresNoOAuth(prm: unknown): boolean {
  if (!prm || typeof prm !== 'object') return false
  const o = prm as Record<string, unknown>
  const authServers = o.authorization_servers
  const bearerMethods = o.bearer_methods_supported
  const hasAuthServers = Array.isArray(authServers) && authServers.length > 0
  const hasBearerMethods = Array.isArray(bearerMethods) && bearerMethods.length > 0
  return !hasAuthServers && !hasBearerMethods
}

/**
 * Detect mixed-auth enforcement: the scanner's anonymous probe at
 * initialize / tools/list succeeded (so `authRequired` is false), but the
 * server actually enforces OAuth on tools/call for mutating tools. Common
 * deployment: tools/list is anonymous (catalog introspection), tools/call
 * for write-shaped tools requires a bearer token.
 *
 * Signal treated as "auth enforced elsewhere":
 *   - any tool in tools/list declares scopes (scopes[] present and non-empty)
 *
 * We do NOT use PRM's bearer_methods_supported as a signal: it's part of
 * the default RFC 9728 PRM shape and present on almost every OAuth-serving
 * MCP, including ones where tools/call is genuinely anonymous. Treating
 * it as a mixed-auth signal re-introduces FPs on servers whose auth is
 * truly optional. Per-tool scopes[] is a much stronger assertion: an
 * operator who ships scopes almost always enforces them.
 *
 * Used by SCOPE-001, AUTH-003, AUTH-005, OAUTH-REVOCATION-001, RESOURCE-001
 * to DECIDE whether their "authRequired=false" severity downgrade applies.
 * Shipped 2026-12-10 after Fable adversarial review BLOCK #2.
 */
export function authLikelyEnforcedElsewhere(r: {
  tools?: Array<{ scopes?: unknown }>
}): boolean {
  return r.tools?.some((t) => Array.isArray(t.scopes) && t.scopes.length > 0) ?? false
}
