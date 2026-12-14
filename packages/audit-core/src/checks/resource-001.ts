import type { Check, CheckOutput, Severity } from '../types'
import { authLikelyEnforcedElsewhere } from './prm-posture'

/**
 * RESOURCE-001: Protected Resource Metadata (RFC 9728) depth-upgrade.
 *
 * The previous version of this check fired one of two findings: the
 * document is missing, or the `authorization_servers` field is missing
 * or empty. That left a lot of real deployment mistakes invisible to
 * the scan: a PRM that advertises a non-URL authorization server, a
 * `resource` identifier that doesn't match the endpoint, a
 * `bearer_methods_supported` that includes `query` (tokens-in-URL
 * leakage), a malformed `scopes_supported`. All of these are the kind
 * of config drift an operator would want to know about.
 *
 * Analogous to HEADERS-001 after its own depth-upgrade: emit one
 * sub-finding per gap, each with its own severity. Behaviour stays
 * deterministic and side-effect-free. No AS reachability probing
 * here — that lives in its own check so RESOURCE-001 can run offline.
 *
 * Sub-findings:
 *   .1  No PRM document served (keep: existing)
 *   .2  authorization_servers missing / empty / non-string elements (keep: existing)
 *   .3  authorization_servers contains entries that are not absolute HTTPS URLs
 *   .4  `resource` field missing or not a string
 *   .5  `resource` field doesn't match the MCP endpoint's canonical URL
 *   .6  bearer_methods_supported includes `query` (token-in-URL risk)
 *   .7  bearer_methods_supported includes an unknown / spec-undefined method
 *   .8  scopes_supported present but not an array of non-empty strings
 */

interface SubFinding {
  id: string
  severity: Severity
  title: string
  evidence: string
  fix: string
}

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'RESOURCE-001',
  category: 'Metadata',
  primarySource: 'RFC 9728 §3 Protected Resource Metadata document',
  confidence: 'HIGH',
  published: true,
} as const

// Bearer presentation methods defined in RFC 6750 §2. `query` is formally
// defined but we treat it as a finding because it leaks tokens into access
// logs; MCP clients should only use the header.
const RFC6750_METHODS = new Set(['header', 'body', 'query'])

function isAbsoluteHttpsUrl(s: unknown): s is string {
  if (typeof s !== 'string') return false
  try {
    const u = new URL(s)
    return u.protocol === 'https:'
  } catch { return false }
}

/**
 * Loose canonical-URL equivalence. The MCP endpoint URL (snapshot.remote.url)
 * and the `resource` identifier in the PRM should describe the same thing,
 * but implementations differ on trailing slashes, case in the host, and
 * default ports. Return true if the pair clearly points at the same resource.
 */
function resourceMatchesEndpoint(resourceField: string, endpointUrl: string): boolean {
  try {
    const a = new URL(resourceField)
    const b = new URL(endpointUrl)
    if (a.hostname.toLowerCase() !== b.hostname.toLowerCase()) return false
    if (a.protocol !== b.protocol) return false
    const trim = (p: string) => p.replace(/\/+$/, '')
    return trim(a.pathname) === trim(b.pathname)
  } catch { return false }
}

export const resource001: Check = {
  id: 'RESOURCE-001',
  severity: 'high',
  title: 'Protected Resource Metadata (RFC 9728) posture',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r) return []

    // Only evaluate on servers that use OAuth. "Uses OAuth" means either
    // the AS metadata was served, or we observed the server requiring auth.
    const usesOauth = Boolean(r.oauthAuthServer) || r.authRequired === true
    if (!usesOauth) return []

    // Optional-OAuth signal: server advertises OAuth (PRM present) but
    // does not enforce it (authRequired=false, anonymous calls succeed).
    // Downgrade severity on PRM-posture sub-findings — no caller is being
    // blocked by mismatched PRM today. Grade-FP review Dec 2026.
    const authOptional = r.authRequired === false && !authLikelyEnforcedElsewhere(r)
    const downgrade = <S extends Severity>(s: S): Severity => {
      if (!authOptional) return s
      if (s === 'high') return 'medium'
      if (s === 'medium') return 'low'
      return s
    }

    const findings: SubFinding[] = []
    const prm = r.oauthProtectedResource

    // .1 No PRM document at all.
    if (!prm || typeof prm !== 'object') {
      findings.push({
        id: 'RESOURCE-001.1',
        severity: downgrade('high'),
        title: 'No /.well-known/oauth-protected-resource document served',
        evidence: `${r.url} uses OAuth (auth required or authorization-server metadata advertised) but serves no Protected Resource Metadata document at /.well-known/oauth-protected-resource. MCP authorization spec revision 2025-06-18 (retained in 2026-07-28) makes RFC 9728 mandatory. Clients cannot discover which authorization servers issue tokens for this resource.`,
        fix: 'Serve /.well-known/oauth-protected-resource as JSON per RFC 9728. The document MUST include an "authorization_servers" array with at least one authorization server issuer URL. The "resource" field SHOULD contain the canonical URL of this MCP endpoint.',
      })
      return emit(r.url, findings)
    }

    const prmObj = prm as Record<string, unknown>

    // .2 authorization_servers missing / empty / non-string elements.
    const authServers = prmObj.authorization_servers
    const authServersValid =
      Array.isArray(authServers) &&
      authServers.length > 0 &&
      authServers.every((s) => typeof s === 'string' && s.length > 0)
    if (!authServersValid) {
      findings.push({
        id: 'RESOURCE-001.2',
        severity: downgrade('high'),
        title: 'Protected Resource Metadata missing authorization_servers',
        evidence: `${r.url} serves /.well-known/oauth-protected-resource but the document does not include a non-empty "authorization_servers" array of strings. Per RFC 9728 and MCP authorization spec revision 2025-06-18, this field MUST be present with at least one authorization server issuer URL.`,
        fix: 'Add an "authorization_servers" field to /.well-known/oauth-protected-resource as a JSON array of at least one issuer URL (the same issuer you advertise in /.well-known/oauth-authorization-server).',
      })
    } else {
      // .3 authorization_servers contains non-HTTPS or malformed URLs.
      const invalid = (authServers as string[]).filter((s) => !isAbsoluteHttpsUrl(s))
      if (invalid.length > 0) {
        findings.push({
          id: 'RESOURCE-001.3',
          severity: downgrade('medium'),
          title: 'authorization_servers contains non-HTTPS or malformed URL',
          evidence: `authorization_servers in /.well-known/oauth-protected-resource contains ${invalid.length} entry/entries that are not absolute HTTPS URLs: ${invalid.map((v) => JSON.stringify(v)).slice(0, 3).join(', ')}${invalid.length > 3 ? ', ...' : ''}. OAuth issuer URLs MUST be absolute https:// URLs per RFC 8414 §2 (which RFC 9728 inherits).`,
          fix: 'Replace each non-HTTPS or malformed entry with the canonical https:// issuer URL as published in that authorization server\'s /.well-known/oauth-authorization-server metadata.',
        })
      }
    }

    // .4 `resource` field missing or not a string.
    const resourceField = prmObj.resource
    const resourcePresentString = typeof resourceField === 'string' && resourceField.length > 0
    if (!resourcePresentString) {
      findings.push({
        id: 'RESOURCE-001.4',
        severity: downgrade('medium'),
        title: 'Protected Resource Metadata missing "resource" identifier',
        evidence: `/.well-known/oauth-protected-resource at ${r.url} has no "resource" string (or it is empty). RFC 9728 §2 defines "resource" as the Protected Resource identifier a client passes to the authorization server as the "resource" parameter (RFC 8707). Without it, clients cannot bind issued tokens to this specific MCP endpoint, which AUDIENCE-001 depends on.`,
        fix: 'Add a "resource" field containing the canonical URL of this MCP endpoint, e.g. "resource": "' + r.url + '".',
      })
    } else {
      // .5 resource field doesn't match the MCP endpoint canonical URL.
      if (!resourceMatchesEndpoint(resourceField, r.url)) {
        findings.push({
          id: 'RESOURCE-001.5',
          severity: downgrade('medium'),
          title: '"resource" identifier doesn\'t match the MCP endpoint',
          evidence: `/.well-known/oauth-protected-resource declares resource=${JSON.stringify(resourceField)}, but the endpoint is ${r.url}. Clients using RFC 8707 pass the "resource" value from PRM to the authorization server; the AS binds the issued token to that identifier. When the PRM resource and the MCP endpoint differ, audience-bound tokens issued for the advertised resource won\'t validate against this endpoint (or vice versa, depending on which side the operator forgot to update).`,
          fix: 'Align the "resource" field in PRM with the canonical URL of the MCP endpoint. If you serve the same MCP at several URLs (e.g. /mcp and /mcp/), publish the canonical one and redirect the others.',
        })
      }
    }

    // .6 bearer_methods_supported includes `query`.
    // .7 bearer_methods_supported includes something not in RFC 6750.
    const bms = prmObj.bearer_methods_supported
    if (Array.isArray(bms)) {
      const methods = bms.filter((m): m is string => typeof m === 'string').map((m) => m.toLowerCase())
      if (methods.includes('query')) {
        findings.push({
          id: 'RESOURCE-001.6',
          severity: downgrade('medium'),
          title: 'bearer_methods_supported advertises "query"',
          evidence: `/.well-known/oauth-protected-resource advertises "query" as an accepted bearer-token method. Per RFC 6750 §2.3, tokens passed in a URL query string end up in access logs, Referer headers, and browser history. MCP clients should only use the Authorization header.`,
          fix: 'Remove "query" from bearer_methods_supported. Keep "header" (and optionally "body" for requests that already send a body).',
        })
      }
      const unknownMethods = methods.filter((m) => !RFC6750_METHODS.has(m))
      if (unknownMethods.length > 0) {
        findings.push({
          id: 'RESOURCE-001.7',
          severity: 'low',
          title: 'bearer_methods_supported advertises a non-RFC-6750 method',
          evidence: `bearer_methods_supported contains ${unknownMethods.map((m) => JSON.stringify(m)).join(', ')}. RFC 6750 §2 defines exactly three methods: "header", "body", "query". Clients that follow the RFC will ignore unknown methods, so an advertised method that isn't in the RFC is either a typo or an extension the client won't understand.`,
          fix: 'Restrict bearer_methods_supported to "header", "body", "query". If you actually use an extension method, document it in resource_documentation and negotiate it out-of-band.',
        })
      }
    }

    // .8 scopes_supported present but malformed.
    if ('scopes_supported' in prmObj) {
      const scopes = prmObj.scopes_supported
      const scopesValid =
        Array.isArray(scopes) &&
        scopes.every((s) => typeof s === 'string' && s.length > 0)
      if (!scopesValid) {
        findings.push({
          id: 'RESOURCE-001.8',
          severity: 'low',
          title: 'scopes_supported is present but malformed',
          evidence: `scopes_supported in /.well-known/oauth-protected-resource is not a non-empty array of non-empty strings. RFC 9728 §2 defines it as a JSON array of scope strings. A malformed value gives clients no useful signal and can crash strict parsers.`,
          fix: 'Either remove scopes_supported or set it to a JSON array of scope strings, e.g. ["read", "write"].',
        })
      }
    }

    return emit(r.url, findings)
  },
}

function emit(url: string, findings: SubFinding[]): CheckOutput[] {
  return findings.map<CheckOutput>((f) => ({
    id: f.id,
    severity: f.severity,
    confidence: 'high',
    title: f.title,
    evidence: f.evidence,
    fix: f.fix,
    docsUrl: 'https://patchbay-mcp.dev/audit/docs/resource-001',
    autofixTemplate: 'oauth21',
  }))
}
