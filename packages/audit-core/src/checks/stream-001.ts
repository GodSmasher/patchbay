import type { Check, CheckOutput } from '../types'

/**
 * STREAM-001: the server speaks the legacy SSE transport (separate POST
 * endpoint plus a long-lived GET /sse connection) instead of the
 * modern Streamable-HTTP transport (one endpoint, POST for requests,
 * optional GET upgrade to text/event-stream for streaming responses).
 *
 * The MCP spec revision 2025-06-18 introduced Streamable-HTTP and
 * marked legacy-SSE as deprecated-but-allowed for backwards
 * compatibility. The 2026-07-28 revision keeps the deprecation in
 * force. Legacy-SSE has two operational drawbacks the modern transport
 * fixes:
 *
 *   - Connection coupling: the client must maintain a long-lived SSE
 *     connection AND a correlated POST channel. Load balancers,
 *     ingress controllers and middleboxes break this pair more often
 *     than the single-endpoint model.
 *   - Session identity split: some legacy-SSE implementations tied
 *     session identity to the SSE connection id without a server-side
 *     Mcp-Session-Id, which is where SESSION-BINDING-001 gets its
 *     name. Streamable-HTTP forced the session binding into one
 *     explicit header.
 *
 * Fires low on legacy-SSE. The server still works for clients that
 * can speak either transport — this is a forward-compat signal, not a
 * vulnerability. Silent on transport=streamable-http or unknown (we
 * cannot report confidently without a successful probe).
 */
export const METADATA = {
  id: 'STREAM-001',
  category: 'Transport',
  primarySource: 'MCP spec revision 2025-06-18: Streamable-HTTP transport introduced, legacy SSE deprecated',
  confidence: 'HIGH',
  published: true,
} as const

export const stream001: Check = {
  id: 'STREAM-001',
  severity: 'low',
  title: 'Server uses deprecated legacy-SSE transport',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.reachable) return []
    if (r.transport !== 'legacy-sse') return []

    return [
      {
        id: 'STREAM-001',
        severity: 'low',
        confidence: 'high',
        title: 'Server uses deprecated legacy-SSE transport',
        evidence: `${r.url} was reached over the legacy SSE transport (separate POST + GET /sse). MCP spec revision 2025-06-18 introduced Streamable-HTTP (one endpoint, POST for requests, optional GET upgrade to text/event-stream) and deprecated legacy-SSE, which the 2026-07-28 revision keeps in force.`,
        fix: 'Migrate to Streamable-HTTP. The reference SDKs (official @modelcontextprotocol/sdk, FastMCP, mcp-python) ship Streamable-HTTP handlers and treat legacy-SSE as back-compat only. Once clients you care about have updated, remove the GET /sse endpoint.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/stream-001',
      },
    ]
  },
}
