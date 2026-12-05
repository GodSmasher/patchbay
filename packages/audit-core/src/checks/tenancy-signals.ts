import type { TargetSnapshot } from '../types'

/**
 * Heuristic: is this MCP server plausibly multi-tenant?
 *
 * IDENTITY-001 is meant to flag the case where the AI agent fans out to
 * many end users and the MCP server has no way to attribute tools/call to
 * the specific user behind the agent. That matters for MULTI-TENANT MCP
 * servers. For single-user personal MCP servers (dev tools, personal
 * automations), token-exchange is irrelevant and firing IDENTITY-001
 * medium reads as noise.
 *
 * No single signal is definitive. Use a layered heuristic and return the
 * evidence so IDENTITY-001 can surface it in the finding. The check falls
 * back to the current behaviour (medium) when any signal matches.
 *
 * Added 2026-12-03 per methodology risk-matrix audit.
 */

export interface TenancyVerdict {
  likelyMultiTenant: boolean
  evidence: string[]
}

// Tokens in scope names, tool names or resource URLs that imply more than
// one tenant exists on this server. Case-insensitive, word boundary not
// required because `workspace_id`, `orgSlug`, `TenantID` all legitimately
// match the plain substring.
const TENANCY_TOKENS = [
  'tenant',
  'organization',
  'organisation',
  'organizations',
  'workspace',
  'workspaces',
  'account_id',
  'customer_id',
  'team',
  'teams',
]

function matchAny(s: string, tokens: readonly string[]): boolean {
  const lower = s.toLowerCase()
  return tokens.some((t) => lower.includes(t))
}

export function tenancyVerdict(snapshot: TargetSnapshot): TenancyVerdict {
  const r = snapshot.remote
  const evidence: string[] = []
  if (!r) return { likelyMultiTenant: false, evidence }

  // 1. scopes_supported on the AS lists a tenancy-shaped scope.
  const scopes = r.oauthAuthServer?.scopes_supported
  if (Array.isArray(scopes)) {
    const hits = scopes.filter((s): s is string => typeof s === 'string').filter((s) => matchAny(s, TENANCY_TOKENS))
    if (hits.length > 0) {
      evidence.push(`AS advertises tenancy-shaped scope(s): ${hits.slice(0, 3).join(', ')}`)
    }
  }

  // 2. Dynamic Client Registration enabled. Single-tenant servers usually
  // hard-code client IDs; DCR is the pattern when many unrelated client
  // integrations need to self-register.
  if (r.oauthAuthServer?.registration_endpoint) {
    evidence.push('AS exposes a Dynamic Client Registration endpoint')
  }

  // 3. PRM resource identifier contains a tenant-shaped token. Typical in
  // multi-tenant deployments where resource identifiers template the
  // tenant in.
  const prmResource = r.oauthProtectedResource?.resource
  if (typeof prmResource === 'string' && matchAny(prmResource, TENANCY_TOKENS)) {
    evidence.push(`PRM resource identifier contains a tenancy-shaped token: ${prmResource}`)
  }

  // 4. Tool names mention tenant/org/workspace. Strong signal — a tool
  // called `list_organizations` or `get_workspace_settings` implies
  // multi-tenant business logic.
  const tools = r.tools ?? []
  const toolHits = tools.map((t) => t.name).filter((n) => matchAny(n, TENANCY_TOKENS))
  if (toolHits.length > 0) {
    evidence.push(`tool name(s) imply multi-tenancy: ${toolHits.slice(0, 3).join(', ')}`)
  }

  return { likelyMultiTenant: evidence.length > 0, evidence }
}
