import type { Check, CheckOutput } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'PROBE-001',
  category: 'Diagnostic',
  primarySource: 'patchbay-original: scanner-side probe-inconclusive marker (not a vulnerability)',
  confidence: 'HIGH',
  published: false,
} as const

export const probe001: Check = {
  id: 'PROBE-001',
  severity: 'info',
  title: 'Probe inconclusive',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r) return []
    if (!r.reachable) {
      return [finding(`Server did not respond to any request. ${r.rawErrors.length} error(s) captured.`, r.rawErrors)]
    }
    const anySignal = r.initializeOk || r.toolsListOk || r.oauthAuthServer || r.oauthProtectedResource || (r.acceptedAuthHeader && r.acceptedAuthHeader !== 'none')
    if (anySignal) return []
    if (r.authRequired) {
      return [{
        id: 'PROBE-001',
        severity: 'info',
        confidence: 'high',
        title: 'Auth-walled server, not audited',
        evidence: `${r.url} requires authentication before any MCP endpoint responds. patchbay has no credentials, so auth posture beyond "auth is enforced" cannot be judged. This is the expected state for a correctly configured OAuth 2.1 server.`,
        fix: 'No action needed if the server is intentionally gated. To audit the authenticated surface, re-run with --auth=<bearer> or --auth-header="<Name>: <value>" (or use `patchbay-audit oauth <url>` for a browser login).',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/probe-001',
      }]
    }
    return [finding(
      `Server at ${r.url} responded but no MCP initialize, no tools/list and no /.well-known/oauth-* metadata succeeded. The probe cannot judge auth posture. "0 findings" below does NOT mean clean.`,
      r.rawErrors,
    )]
  },
}

function finding(evidence: string, rawErrors: string[]): CheckOutput {
  const errSuffix = rawErrors.length > 0 ? ` First error: ${rawErrors[0]}` : ''
  return {
    id: 'PROBE-001',
    severity: 'info',
    confidence: 'high',
    title: 'Probe inconclusive, cannot judge auth posture',
    evidence: evidence + errSuffix,
    fix: 'Check the URL. The server may use a different transport (SSE / Streamable HTTP GET), require auth before any endpoint responds, or sit behind a path like /sse or /messages. Re-run with --json to inspect the raw snapshot.',
    docsUrl: 'https://patchbay-mcp.dev/audit/docs/probe-001',
  }
}
