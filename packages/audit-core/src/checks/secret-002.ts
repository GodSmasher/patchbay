import type { Check, CheckOutput } from '../types'
import { isLikelyUpstreamEnvVar } from './upstream-service-patterns'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SECRET-002',
  category: 'Config',
  primarySource: 'Env-variable leakage pattern; patchbay-original',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

/**
 * SECRET-002 is meant to flag the case where the MCP server authenticates
 * ITS OWN CLIENTS with a static long-lived credential and no refresh. The
 * source heuristic (name-matches on KEY/TOKEN/SECRET env vars, no
 * refresh_token request call) also fires on the MUCH more common case
 * of an MCP server that uses static credentials to CALL UPSTREAM SERVICES
 * (GitHub, Stripe, OpenAI, databases). Those are long-lived by design —
 * Stripe and Twilio keys don't have refresh tokens because the API
 * doesn't offer any.
 *
 * Audit 2026-12-01 (methodology risk matrix): downgrade severity when
 * every env var matches a known upstream-service prefix. Fall back to
 * the original medium fire when at least one env var does not match
 * (likely a server-own credential) and surface which names fall into
 * which bucket so the operator can judge.
 */
export const secret002: Check = {
  id: 'SECRET-002',
  severity: 'medium',
  title: 'Secret from env with no refresh path',
  run: (snapshot): CheckOutput[] => {
    const d = snapshot.directory
    if (!d) return []
    if (d.secretEnvVarsUsed.length === 0) return []
    if (d.hasRefreshTokenPath) return []

    const upstream = d.secretEnvVarsUsed.filter(isLikelyUpstreamEnvVar)
    const unknown = d.secretEnvVarsUsed.filter((n) => !isLikelyUpstreamEnvVar(n))

    // Every env var looks upstream. Fire info/low: the finding is that
    // long-lived credentials exist in env, but the operator can answer
    // "these are for calling third-party APIs that don't offer refresh
    // tokens" and be correct. Not what SECRET-002 is meant to flag.
    if (unknown.length === 0) {
      return [
        {
          id: 'SECRET-002',
          severity: 'info',
          confidence: 'low',
          title: 'Static env credentials match upstream-service patterns',
          evidence:
            `Env vars read as credentials: ${d.secretEnvVarsUsed.join(', ')}. ` +
            `All match a known upstream-service prefix (GitHub, Stripe, OpenAI, databases, cloud providers, etc.). ` +
            `SECRET-002 is meant to flag credentials the MCP server uses to authenticate ITS CLIENTS, not credentials ` +
            `the server uses to call third-party APIs. These look like the latter.`,
          fix:
            `If any of these is in fact the MCP server's own client-facing credential (not an upstream call), ` +
            `rotate on a schedule or move to OAuth 2.1 with refresh tokens. Otherwise no action needed on SECRET-002.`,
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/secret-002',
        },
      ]
    }

    // Mixed or fully-unknown set. Fire medium but surface which names
    // are server-own (unknown-pattern) vs upstream so the operator can
    // judge quickly. The server-own names are the ones SECRET-002
    // actually cares about.
    const upstreamNote = upstream.length > 0
      ? ` Upstream-service env vars also detected (${upstream.join(', ')}) are not SECRET-002's concern and are listed only for completeness.`
      : ''
    return [
      {
        id: 'SECRET-002',
        severity: 'medium',
        confidence: 'medium',
        title: 'Long-lived credential in env, no refresh flow found',
        evidence:
          `Env vars that look like server-own credentials (not matching known upstream-service prefixes): ` +
          `${unknown.join(', ')}. No refresh_token request found in source.${upstreamNote}`,
        fix: 'Switch to OAuth 2.1 refresh tokens. Rotate at least every 24h; never store long-lived API keys as the only credential.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/secret-002',
        autofixTemplate: 'oauth21',
      },
    ]
  },
}
