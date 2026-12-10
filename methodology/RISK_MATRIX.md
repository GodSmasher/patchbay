# Methodology Risk Matrix

**Scope.** Per-check audit record: how each `packages/audit-core/src/checks/*.ts` check fires, its confidence tier, known skip conditions, and hypothesised false-positive patterns.

**Purpose.** Backbone document for per-family methodology audits. Each entry here can be reviewed independently against operator replies, scanner drift, and spec revisions. Updated when a new check lands or an operator reply surfaces a pattern not already enumerated.

**Status.** Living document. Numbers reflect the scanner at commit time.

**Last reviewed.** 2026-11-30 (commit after PR #94).

---

## Audit entries

### AUTH-001 — no authentication required
- **Fires when.** `r.reachable` and `r.toolsListOk` and `!r.authRequired`, with severity picked by a cascade: `publicByDesign` → info/high, `prmDeclaresNoOAuth` → info/high, `allToolsReadOnlyAnnotated` → info/medium, `isReadOnlyCatalog` → info/medium, IAM-host pattern → info/medium, `!hasWriteTools` → info/medium, `!hasHeavyWriteTools` → high, else critical.
- **Confidence tier.** HIGH on critical/high paths; MEDIUM on downgrade paths.
- **Known skips.** Four operator-friendly downgrade signals (ai-catalog.json declaration, PRM no-OAuth posture per RFC 9728, all-tools readOnlyHint, name-shape read-only catalog) + IAM-host regex for googleapis/amazonaws/azure.
- **FP patterns.** Historically high. Four downgrades were added 2026-11-29/30 after three cold-mail replies (Wave, SimFuse, Sweepless) reported mis-grading. Current residual risk: a server that genuinely mutates state but uses only read-shaped tool names (`get_processed_quote` style) would auto-downgrade. Addressed in-check by inviting operators to rename.
- **Audit priority.** Low — actively tuned.

### AUTH-002 — static credential, no OAuth discovery
- **Fires when.** `authRequired` and `acceptedAuthHeader ∈ {api-key, bearer}` and neither PRM nor AS metadata served.
- **Confidence tier.** HIGH.
- **Known skips.** Metadata served (either doc) → skip.
- **FP patterns.**
  - Private deployments that host PRM at a non-root path (`/mcp/.well-known/oauth-protected-resource`). Depends on what paths the crawler actually tries.
  - API-key behind a reverse proxy that is itself the OAuth RP: downstream accepts bearer but no discovery exists because the gateway handles OAuth.
- **Audit priority.** Low.

### AUTH-003 — missing /.well-known/oauth-protected-resource
- **Fires when.** OAuth is in play and PRM document is missing.
- **Confidence tier.** HIGH.
- **Known skips.** `prmDeclaresNoOAuth` early-return (shipped PR #91).
- **FP patterns.** Shares AUTH-007's CDN-at-edge risk if a CDN WAF intercepts the `/.well-known/` request.
- **Audit priority.** Low.

### AUTH-004 — RETIRED
- Returns `[]` unconditionally since audit-core 0.3.4. ID retained for stored-report compatibility. `published: false`.

### AUTH-005 — missing /.well-known/oauth-authorization-server
- **Fires when.** OAuth is in play and AS metadata document is missing.
- **Confidence tier.** HIGH.
- **Known skips.** `prmDeclaresNoOAuth` early-return (shipped PR #91).
- **FP patterns.** Same CDN-at-edge risk as AUTH-003.
- **Audit priority.** Low.

### AUTH-006 — DCR rejects RFC 8252 loopback redirects
- **Fires when.** `r.dcrLoopback.attempted` and `outcome === 'rejected'`.
- **Confidence tier.** HIGH (active probe).
- **Known skips.** Probe not attempted, outcome accepted or no-endpoint, outcome inconclusive → info/low.
- **FP patterns.**
  - Rate-limit at registration endpoint lands in `inconclusive`. Safe.
  - AS rejects loopback for a policy reason unrelated to URI shape (missing `software_statement` for anonymous DCR). Probe cannot discriminate shape-rejection from policy-rejection.
- **Audit priority.** Medium — low fire volume, but every FP is user-visible.

### AUTH-007 — invalid bearer returns wrong status
- **Fires when.** `authRequired` and `acceptedAuthHeader != 'bearer'` and `invalidTokenStatus` is a number and `!= 401`.
- **Confidence tier.** HIGH.
- **Known skips.** Status unknown, status 401, bearer-primary servers (AUTH-002 territory), `wafChallenge && invalidTokenStatus === 403` (shipped 2026-12-03).
- **FP patterns (addressed 2026-12-03).**
  - **CDN/WAF returns 403 at edge** before the MCP server sees the probe. Cloudflare / Fastly bot-protection rules reject unsigned Authorization headers. The origin would have returned 401.
    - **Mitigation shipped:** `waf-detect.ts` helper populates `snapshot.remote.wafChallenge` from explicit WAF signals (`cf-mitigated: challenge`, `x-sucuri-block`, `x-waf-challenge`, Cloudflare 403/503 with `cf-ray` and no `cf-cache-status`). AUTH-007 skips when `wafChallenge && status === 403`.
  - Reverse proxy enforcing mTLS returns 403 when client cert is missing. Not addressed: no header signal to distinguish from origin 403.
- **Audit priority.** Reduced from HIGH to LOW after the shared WAF-signal patch.

### AUDIENCE-001 / AUDIENCE-002 — audience validation (active probe)
- Opt-in default-on probes attempting token reuse across resources. Covered under active-probe tier.

### ANNOTATIONS-001 — tool annotation contradicts tool name
- Fires when a tool's `readOnlyHint: true` contradicts a write-shaped name (`delete_user`, `send_payment`). Runs in parallel to AUTH-001's annotation-downgrade path so a lying annotation still catches a finding.

### DUAL-RESOURCE-001 — divergent Protected Resource Metadata sources
- **Fires when.** WWW-Authenticate challenge contains `resource_metadata=...` and the well-known PRM is present and the two disagree (host mismatch on resource, missing AS, or metadata URL on a different host than the resource).
- **Confidence tier.** HIGH (passive comparison).
- **Known skips.** No challenge, no PRM, no `resource_metadata=` in challenge, no skews detected.
- **FP patterns.**
  - Challenge served by CDN that injects its own WWW-Authenticate. Same CDN-at-edge pattern.
  - AS rotation window during migration — technically true but accurate as a migration-safety signal.
- **Audit priority.** Low.

### HEADERS-001.1–.11 — security-header posture
- 11 sub-findings covering CSP, HSTS, X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy and friends.
- **Confidence tier.** HIGH per sub-finding on static headers.
- **Known skips.** `wafChallenge === true` emits a single info sub-finding (`HEADERS-001.0`) and suppresses the value checks (shipped 2026-12-03).
- **FP patterns (addressed 2026-12-03).**
  - **WAF challenge intercepts the probe.** Scanner captures a challenge page; its headers are the WAF's, not the server's. Every value check would judge the challenge page.
    - **Mitigation shipped:** `waf-detect.ts` populates `snapshot.remote.wafChallenge` on explicit WAF signals (see AUTH-007 entry for the exact signal list). HEADERS-001 then emits `HEADERS-001.0` (info, "not evaluated") and skips the other sub-findings.
  - **MCP endpoint's JSON/401/405 response misses host-level security headers.** Many operators set HSTS/XFO/XCTO on the HTML root but not on the JSON MCP endpoint. Scanner's POST probe to `/mcp` landed on a response that didn't include the operator-set headers, and HEADERS-001.1/.3/.5 would false-positive.
    - **Mitigation shipped:** probe/remote.ts does a secondary browser-style HEAD against the host root (`/`) with a Chrome UA and HTML `Accept`. Captures `hostResponseHeaders`. HEADERS-001 reads the union of the MCP-endpoint response headers and the host-level headers, so a header on either is counted as present. Measured impact on F+D cohort 50-host sample: HEADERS-001.1 fires 31→22 (-9), .3 23→17 (-6), .5 20→19 (-1), total 16 FPs eliminated per 50 hosts (estimated ~190 across the 596-host cohort).
  - **CDN passes through transparently.** When the CDN forwards the request to origin without intervention (normal operation), scanner sees exactly what users see — no FP, no skip. `snapshot.remote.cdnVendor` is recorded as metadata only.
- **Audit priority.** Reduced from HIGH to LOW after the WAF-challenge skip + host-level header union.

### IDENTITY-001 — AS does not advertise RFC 8693 token exchange
- **Fires when.** AS metadata served and `grant_types_supported` does not include `urn:ietf:params:oauth:grant-type:token-exchange`.
- **Confidence tier.** MEDIUM.
- **Known skips.** No AS metadata, token-exchange grant listed.
- **FP patterns.**
  - Single-user MCP servers (personal dev tools). The check acknowledges this: severity rises to high only once a multi-tenant signal is in the snapshot.
  - Operator uses PRIVATE_KEY_JWT client auth with user assertions in subject_token — RFC 8693 advertised OOB. Rare.
- **Audit priority.** Medium. Add multi-tenant heuristic (scopes containing tenant/org/workspace, DCR present, /tenants endpoint) to lower baseline noise.

### MANIFEST-001 — tool manifest changed
- Observes a diff between the current `tools/list` and the last stored snapshot for the same host.
- Cold-mail subject currently reads "tool manifest changed", which parses as accusation. "Recent change detected" is more honest — it is a diff-observation, not a judgement. Rename on cold-mail-template-v3.

### PKCE-001 — AS does not advertise S256
- Fires when `code_challenge_methods_supported` is missing or does not include `S256`.
- Confidence HIGH on metadata read.

### PKCE-002 — AS accepts plain PKCE
- **Fires when.** Headless OAuth probe attempted and `pkcePlain.outcome='accepted'`.
- **Confidence tier.** HIGH.
- **Known skips.** Probe not attempted, outcome ≠ accepted.
- **FP patterns.**
  - AS issues an error code in a 200 body rather than a 302 redirect — probe could mis-classify. Depends on how outcome='accepted' is computed.
  - Rate-limited AS that issues a canned error code for all /authorize requests — legacy pattern.
- **Audit priority.** Medium — low volume but every FP is reputationally costly.

### PKCE-003 — does not exist
- Gap: an AS that accepts /authorize without `code_challenge` at all is a critical OAuth 2.1 violation (§4.1.1). No check today. Backlog candidate.

### POISONING-001 / 002 / 003 — prompt / tool-description poisoning
- See individual files; last audited during Andrii validation harness run.

### RESOURCE-001.1 — no PRM served
- **Fires when.** `usesOauth` (AS metadata present or `authRequired`) and PRM is missing/non-object.
- **Confidence tier.** HIGH.
- **Known skips.** `usesOauth=false` → check doesn't run at all. A Sweepless-style no-OAuth server does not reach this check because neither AS metadata nor `authRequired` is set.
- **FP patterns.** None observed when the `usesOauth` guard holds.

### RESOURCE-001.2 — authorization_servers missing/empty/malformed
- Fires when PRM is served but its `authorization_servers` is not a non-empty array of non-empty strings.
- Note on the no-OAuth posture: when an operator serves PRM with empty `authorization_servers` + empty `bearer_methods_supported` AND also sets `authRequired=true`, RESOURCE-001.2 fires. This is correct: the operator declared no OAuth and still requires auth, which is self-contradictory config. No skip needed.

### RESOURCE-001.3 — non-HTTPS / malformed authorization_server URL
- Medium severity, HIGH confidence. No FP vector.

### RESOURCE-001.4 / .5 — `resource` field missing or mismatched
- Medium severity, HIGH confidence. `.5` uses a loose host+path equivalence check; trailing-slash and default-port variance tolerated.

### RESOURCE-001.6 — `bearer_methods_supported` includes `query`
- Medium severity. RFC 6750 §2.3 is unambiguous. No FP.

### RESOURCE-001.7 — `bearer_methods_supported` includes non-RFC-6750 method
- Low severity. Rare FP: operator uses a documented extension method. Severity already low.

### RESOURCE-001.8 — `scopes_supported` malformed
- Low severity, cosmetic. No FP vector.

### SECRET-001 — plaintext credential in source
- Source-tier heuristic.

### SECRET-002 — long-lived credential in env, no refresh path
- **Fires when.** Source clone available, `secretEnvVarsUsed.length > 0`, `hasRefreshTokenPath=false`.
- **Confidence tier.** CONTEXTUAL / MEDIUM on server-own; LOW when every env var is upstream-shaped.
- **Known skips.** No directory snapshot, no env vars flagged, refresh-token flow detected in source.
- **FP patterns (addressed 2026-12-01).**
  - Server uses env vars for upstream OAuth client credentials (e.g. `GITHUB_TOKEN`, `STRIPE_SECRET_KEY`). Not an MCP-server auth credential.
    - **Mitigation shipped:** `upstream-service-patterns.ts` helper + two-tier severity. When every `secretEnvVarsUsed` matches a known upstream-service prefix (GitHub, Stripe, OpenAI, databases, cloud providers, etc.), SECRET-002 fires at info/low with a title that names the pattern. Mixed sets fire medium but surface server-own names explicitly and list upstream names in a trailing completeness note.
  - Refresh flow is handled by a library (`@octokit/rest` auto-refreshes). `hasRefreshTokenPath` regex misses it.
    - **Not addressed this pass.** Library-presence heuristic has false-negative risk (an import of googleapis does not prove refresh is actually used). Deferred until we have an operator reply that pinpoints the concrete library case.
- **Audit priority.** Reduced from HIGH to LOW after the upstream-exclusion patch. Revisit if the library-abstraction FP pattern surfaces in operator replies.

### SESSION-BINDING-001 / UPSTREAM-IDENTITY-BYPASS-001
- CVE-backed checks. See individual files.

### TRANSPORT-001 / 002, REDIRECT-001 / 002, SCOPE-001 / 002, SAMPLING-001, IMPLICIT-001, ISS-001, URITEMPLATE-001, DEPRECATED-001, OAUTH-REVOCATION-001, PROBE-001, MANIFEST-002, SDK-CVE-001, AUTHORITY-ATTESTATION-001
- Not individually audited in this pass. Add entries as each family comes up for review.

---

## Cross-cutting gaps

**WAF/CDN detection as a shared skip signal.** ✅ Shipped 2026-12-03. `waf-detect.ts` helper exposes `detectCdnVendor` (metadata) + `detectWafChallenge` (actionable). RemoteProbe gains `cdnVendor` and `wafChallenge` fields. HEADERS-001 emits `HEADERS-001.0` info and skips value checks when `wafChallenge` is true; AUTH-007 skips when `wafChallenge && status === 403`. Signals: `cf-mitigated: challenge`, `x-sucuri-block`, `x-waf-challenge`, Cloudflare 403/503 with `cf-ray` but no `cf-cache-status`.

**PKCE-003 backlog.** OAuth 2.1 §4.1.1 makes PKCE mandatory. An AS that accepts /authorize without `code_challenge` is a critical violation; no check exists today.

**IDENTITY-001 multi-tenancy signal.** IDENTITY-001 fires for every OAuth MCP server. Single-user personal MCPs legitimately don't need token-exchange. Add multi-tenant heuristic to shift single-user cases to info.

**SECRET-002 source-heuristic audit.** CONTEXTUAL + source-tier = highest FP cost per fire. `secretEnvVarsUsed` and `hasRefreshTokenPath` regex quality unaudited.

---

## Publishing convention

Public /methodology page should state the verification-tier ceiling explicitly:

- **Tier A — source-confirmed (HIGH confidence).** Static source clone + ast-walk.
- **Tier B — metadata-tier (HIGH / CONTEXTUAL).** PRM / AS / tools-list parse.
- **Tier C — active probe (HIGH / MEDIUM, default-on).** DCR loopback, headless OAuth, PKCE-plain, audience validation.

Explicit non-verification: PKCE server-side enforcement and AUTH-001 behavioural (actual mutation on no-auth server) are not verified. Scanner refuses destructive calls.

---

## Per-family audit order (post-Vitor onboarding)

1. **Week 1.** HEADERS-001 family (11 sub-findings) + AUTH-007 → introduces `wafDetected` signal, blast radius covers both FP vectors.
2. **Week 2.** SECRET-002 source heuristic → highest FP cost among source-tier checks.
3. **Week 3.** PKCE-001 / PKCE-002 + new PKCE-003 → finishes OAuth 2.1 verification story.
4. **Week 4.** IDENTITY-001 multi-tenancy signal → polish, readability win.
5. **Week 5.** AUDIENCE-001 / 002 + AUTH-006 active-probe tier → standalone pass for the only cohort where we hit live endpoints.

Order can shift when operator replies surface a pattern not currently top-of-list.
