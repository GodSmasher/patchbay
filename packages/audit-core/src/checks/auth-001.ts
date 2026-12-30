import type { Check, CheckOutput } from '../types'
import { allToolsReadOnlyAnnotated, declaredWriteTools, hasHeavyWriteTools, hasWriteTools, isAmbiguousWriteOnly, isReadOnlyCatalog } from './tool-shapes'
import { prmDeclaresNoOAuth } from './prm-posture'
import { advertisesOAuth, anonymousCallEvidence, calledToolsNote } from '../lib/anonymous-calls'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'AUTH-001',
  category: 'OAuth',
  primarySource: 'MCP Authorization spec §auth-required + three-way severity matrix for tool-verb shape',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

export const auth001: Check = {
  id: 'AUTH-001',
  severity: 'critical',
  title: 'No authentication required',
  run: (snapshot): CheckOutput[] => {
    const r = snapshot.remote
    if (!r || !r.reachable) return []
    if (!r.toolsListOk) return []
    if (r.authRequired) return []

    if (r.publicByDesign) {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          confidence: 'high',
          title: 'Public, documented no-auth pattern',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. The server publishes /.well-known/ai-catalog.json declaring this is intentional (${r.publicByDesignEvidence ?? 'no-auth posture'}). No fix needed.`,
          fix: 'If this server mutates state on behalf of the caller rather than the end-user (e.g. a broker that signs on behalf of a wallet), the ai-catalog declaration is misleading; serve OAuth 2.1 instead.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    // PRM declares no-OAuth posture (empty authorization_servers + empty
    // bearer_methods_supported per RFC 9728). Treat as public-by-design
    // declared via the Protected Resource Metadata path. Shipped 2026-11-30
    // after Sweepless in Seattle replied that their conformant RFC 9728
    // no-OAuth signal was being ignored in favour of surface-level checks.
    if (prmDeclaresNoOAuth(r.oauthProtectedResource)) {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          confidence: 'high',
          title: 'Public read-only server declared via PRM (no authorization_servers)',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. The server serves /.well-known/oauth-protected-resource with no authorization_servers and no bearer_methods_supported, which is a conformant RFC 9728 signal that no OAuth flow applies. No fix needed.`,
          fix: 'If this server actually mutates state for end-users, publish authorization_servers and bearer_methods_supported in PRM so the OAuth flow is discoverable; otherwise this posture is fine.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    // Observed call behaviour outranks inferred name/annotation shape:
    // a refused call is direct evidence, a read-shaped name is a guess.
    const callEvidence = anonymousCallEvidence(r)

    // Operator-declared read-only via MCP tool annotations (every tool
    // carries readOnlyHint: true and none carries destructiveHint: true).
    // Spec says annotations are UX hints not security guarantees, so this
    // is a MEDIUM-confidence signal; ANNOTATIONS-001 fires in parallel on
    // any tool whose name contradicts the annotation, so a server that
    // lies here still catches a separate medium finding.
    if (callEvidence !== 'refused' && allToolsReadOnlyAnnotated(r.tools)) {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          confidence: 'medium',
          title: 'Public read-only server declared via tool annotations',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. Every tool carries annotation readOnlyHint: true with no destructiveHint: true. Operator-declared read-only per MCP 2026-07-28 tool annotations. ANNOTATIONS-001 runs in parallel and will flag any tool whose name contradicts the annotation (e.g. destructive-named tool with readOnlyHint: true).`,
          fix: 'No fix needed if the annotations reflect reality. If any tool actually mutates state, remove the readOnlyHint on that tool (or set destructiveHint: true) so AUTH-001 fires with correct severity.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    // Auto-detect read-only catalog / docs server pattern when the operator
    // has NOT published the explicit ai-catalog.json declaration. Shipped
    // 2026-11-29 after two cold-mail recipients (Wave docs endpoint,
    // SimFuse catalog) replied that AUTH-001 critical was wrong against
    // their public read-only servers. Medium confidence because the only
    // signal is tool-name shape; an operator declaration would still be
    // preferred. If this misses (e.g. the server does mutate state via a
    // read-shaped tool name like `get_processed_quote`), the operator is
    // invited to tell us so we can tune the heuristic.
    // The operator's own annotations outrank name shape: a tool marked
    // readOnlyHint: false on a server that marks its reads as read-only is a
    // write, even when its name carries no write verb.
    const declaredWrites = declaredWriteTools(r.tools)
    if (callEvidence !== 'refused' && declaredWrites.length === 0 && isReadOnlyCatalog(r.tools)) {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          confidence: 'medium',
          title: 'Auto-detected public read-only server (no write-shaped tools)',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. Every tool name is read-shaped (get / list / search / fetch / read / query / show / describe / view / lookup / find / inspect / explain / no-verb) with zero write-shaped tokens. Treating as public-by-design. If any of these tools actually mutate state, publish /.well-known/ai-catalog.json to document the posture and add a write-shaped tool name for the mutating path.`,
          fix: 'No fix needed if the server is in fact read-only. If any tool mutates state, rename it to carry the write verb (create_/update_/send_/delete_) so this heuristic re-classifies and the correct severity fires; alternatively serve OAuth 2.1.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    // Hosts whose auth model is transport-layer IAM, not MCP bearer tokens.
    // tools/list is public discovery; tools/call always requires credentials via
    // the hosting platform's own auth layer (Google SA, AWS SigV4, Azure AAD).
    // Reporting AUTH-001 critical here is a false positive the scanner cannot
    // tell apart without attempting a mutating call, which we refuse to do.
    const iamHostPatterns: Array<{ pattern: RegExp; platform: string }> = [
      { pattern: /\.googleapis\.com$/, platform: 'Google Cloud IAM' },
      { pattern: /\.amazonaws\.com$|\.api\.aws$/, platform: 'AWS SigV4' },
      { pattern: /\.azure\.com$|\.azure-api\.net$/, platform: 'Azure AAD' },
    ]
    let iamPlatform: string | null = null
    try {
      const host = new URL(r.url).hostname
      for (const { pattern, platform } of iamHostPatterns) {
        if (pattern.test(host)) { iamPlatform = platform; break }
      }
    } catch {}
    if (iamPlatform) {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          confidence: 'medium',
          title: `Platform-IAM-protected (${iamPlatform})`,
          evidence: `tools/list returned ${r.tools.length} tool(s) without MCP-level credentials at ${r.url}. Host matches ${iamPlatform} pattern: the authentication layer is enforced by the hosting platform (service accounts, signed requests, or managed identities), not by MCP bearer tokens. tools/list is discovery; tools/call requires platform credentials.`,
          fix: 'No action needed if the host truly enforces IAM on tools/call. patchbay does not attempt mutating calls to verify, so this is downgraded to info rather than critical.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    if (callEvidence === 'refused') {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          // A refusal is evidence for the tools that were called. It is a
          // statement about the whole server only when every tool was called.
          confidence: calledToolsNote(r).notCalled === 0 ? 'high' : 'medium',
          title: calledToolsNote(r).notCalled === 0
            ? 'Tool list is public, tool calls require credentials'
            : 'Tool list is public, the tested tool calls require credentials',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}, and every tool call made without credentials was refused. ${calledToolsNote(r).text}`,
          fix: 'No action needed. If the tool names or descriptions are themselves sensitive, require a token on tools/list as well.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    const writes = hasWriteTools(r.tools) || declaredWrites.length > 0
    if (!writes) {
      return [
        {
          id: 'AUTH-001',
          severity: 'info',
          confidence: 'medium',
          title: 'Public read-only server (no auth)',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. All tool names look read-only (get/list/search/...). This is a documented pattern for public data servers, not necessarily a vulnerability.`,
          fix: 'If this server is intended to be public and read-only, no action needed. If any tool mutates state, add OAuth 2.1.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }

    // Split by mutation intent: a tool named `send_payment` / `delete_user` /
    // `charge_card` carries explicit heavy-write intent that no one deploys
    // unauthenticated by accident — AUTH-001 critical. A tool named
    // `start_app` / `run_example` / `execute_sql` is ambiguous: scanner cannot
    // prove without issuing a destructive call whether the mutation hits
    // third-party state or stays client-local. High rather than critical,
    // with the tool list surfaced so the reader can judge.
    const heavy = hasHeavyWriteTools(r.tools)
    const writeTools = [...new Set([...r.tools.filter((t) => hasWriteTools([t])).map((t) => t.name), ...declaredWrites])].slice(0, 5)
    const nameShaped = hasWriteTools(r.tools)

    // The server publishes OAuth metadata and the scan did not see a tool
    // call succeed without credentials. A public catalog with token-gated
    // calls is a common, legitimate layout, so "no authentication required"
    // is not established. Report it as an open question, not as critical.
    if (advertisesOAuth(r) && callEvidence !== 'succeeded') {
      const tested = callEvidence === 'inconclusive'
        ? 'Tool calls without credentials were attempted but failed for a reason unrelated to authentication, so they do not show whether a token is enforced.'
        : 'No tool was called, so enforcement on tools/call was not tested.'
      return [
        {
          id: 'AUTH-001',
          severity: 'medium',
          confidence: 'medium',
          title: 'Tool list is public, enforcement on tool calls not verified',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}, including write tool(s): ${writeTools.join(', ')}${r.tools.length > 5 ? ', …' : ''}. The server advertises OAuth. ${tested}`,
          fix: 'Confirm that tools/call rejects requests without a valid token (HTTP 401 with WWW-Authenticate). If it does, this is a public catalog by design and needs no change; requiring the token on tools/list too removes the ambiguity. If calls go through without a token, treat this as critical. Run with --probe-tool-calls on a server you own to test read-only calls.',
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }
    // Say only what was observed. "No authentication required" is a claim
    // about tools/call, and it is established only when a call without
    // credentials came back with a result. Otherwise the finding is that the
    // catalog is open and nothing the server publishes points to a credential.
    const callSucceeded = callEvidence === 'succeeded'
    const verified = callSucceeded
      ? ' A tool call without credentials returned a result.'
      : callEvidence === 'inconclusive'
        ? ' The server publishes no OAuth metadata. Tool calls without credentials were attempted but failed for a reason unrelated to authentication, so this scan does not show whether tools/call asks for a credential such as an API key.'
        : ' The server publishes no OAuth metadata. No tool was called, so this scan does not show whether tools/call asks for a credential such as an API key.'
    const ifAlreadyGated = callSucceeded
      ? ''
      : 'If tools/call already rejects requests without a key or token, ask for the same credential on initialize and tools/list, or declare the open catalog in /.well-known/oauth-protected-resource; either one settles this finding. Otherwise: '
    // Weakest case: every write-shaped name rests on a word that is as often
    // a noun as a verb (sync, schedule, import, ...), the operator declared
    // nothing, and no call was observed. That is a question for the
    // operator, not a high finding.
    const nameWrites = r.tools.filter((t) => hasWriteTools([t]))
    // The operator says these tools write and says they are not destructive
    // (readOnlyHint: false, destructiveHint: false): book_call, place_order,
    // report_outcome. Anyone can add an entry through them without
    // credentials, which is often the point, like a public form. That is
    // worth saying and it is not a high finding. A heavy-write name, a tool
    // without the non-destructive mark, or an observed call keeps it high.
    const writeEvidence = r.tools.filter((t) => hasWriteTools([t]) || declaredWrites.includes(t.name))
    const allDeclaredAdditive = writeEvidence.length > 0 && writeEvidence.every(
      (t) => t.annotations?.readOnlyHint === false && t.annotations?.destructiveHint === false,
    )
    if (!heavy && !callSucceeded && declaredWrites.length > 0 && allDeclaredAdditive) {
      return [
        {
          id: 'AUTH-001',
          severity: 'medium',
          confidence: 'medium',
          title: 'Tool list is open and anyone can call tools that add or submit something (declared non-destructive, calls not tested)',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. The server marks these tools as not read-only and as non-destructive (destructiveHint: false): ${writeTools.join(', ')}${writeEvidence.length > 5 ? ', …' : ''}. Without credentials anyone can create entries through them, for example bookings, orders or messages. That is often intended, like a public form, and it can be abused for spam or junk entries.${verified}`,
          fix: `If open submission is intended, no change is required; rate-limit these tools and declare the open posture in /.well-known/oauth-protected-resource. ${ifAlreadyGated}${callSucceeded ? 'If' : 'if'} only known callers should use them, require OAuth 2.1 bearer tokens.`,
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }
    if (!heavy && !callSucceeded && declaredWrites.length === 0 && nameWrites.length > 0 && nameWrites.every((t) => isAmbiguousWriteOnly(t.name))) {
      return [
        {
          id: 'AUTH-001',
          severity: 'medium',
          confidence: 'low',
          title: 'Tool list is open and a tool name may describe a change (ambiguous name, calls not tested)',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. Tool name(s) that can be read as a change or as a noun: ${writeTools.join(', ')}${nameWrites.length > 5 ? ', …' : ''}. Words such as sync, schedule, import or merge appear in read tools as well, so the name alone does not show that the tool changes anything.${verified}`,
          fix: `If these tools only read, mark every tool with the annotation readOnlyHint: true; the finding then becomes informational. ${ifAlreadyGated}${callSucceeded ? 'If' : 'if'} they do change state, require OAuth 2.1 bearer tokens.`,
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        },
      ]
    }
    if (!heavy) {
      return [
        {
          id: 'AUTH-001',
          severity: 'high',
          confidence: 'medium',
          title: callSucceeded
            ? 'No authentication required (scaffolding/ambiguous-mutation tools)'
            : 'Tool list is open and no authentication is advertised (scaffolding/ambiguous-mutation tools, calls not tested)',
          evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. ${declaredWrites.length > 0 ? 'The server marks its read tools readOnlyHint: true and these as not read-only, or their names describe a change' : nameShaped ? 'Tool names that describe a change without naming a clearly heavy one (start_/run_/execute_/sync_/drop_/…)' : 'Write-shaped tools'}: ${writeTools.join(', ')}${r.tools.length > 5 ? ', …' : ''}. Scanner cannot prove these alter third-party state without issuing a destructive call.${verified}`,
          fix: `${ifAlreadyGated}${callSucceeded ? 'If' : 'if'} these tools genuinely mutate state (local disk, remote service, user data), require OAuth 2.1 bearer tokens. If they are read-only / client-local dev helpers, document the no-auth posture via /.well-known/ai-catalog.json.`,
          docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
          autofixTemplate: 'oauth21',
        },
      ]
    }

    return [
      {
        id: 'AUTH-001',
        // Critical is a claim that tools can be called without credentials,
        // so it needs a call that came back with a result. An open list with
        // heavy-write tools and no advertised authentication is suspicious,
        // not proven: high.
        severity: callSucceeded ? 'critical' : 'high',
        confidence: callSucceeded ? 'high' : 'medium',
        title: callSucceeded
          ? 'No authentication required (server has write tools)'
          : 'Tool list is open and no authentication is advertised (server has write tools, calls not tested)',
        evidence: `tools/list returned ${r.tools.length} tool(s) without credentials at ${r.url}. Heavy-write tool(s) detected: ${writeTools.join(', ')}${r.tools.length > 5 ? ', …' : ''}.${verified}`,
        fix: `${ifAlreadyGated}${callSucceeded ? 'Require' : 'require'} OAuth 2.1 bearer tokens. Serve /.well-known/oauth-protected-resource and reject unauthenticated requests on initialize and tools/* endpoints.`,
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
        autofixTemplate: 'oauth21',
      },
    ]
  },
}
