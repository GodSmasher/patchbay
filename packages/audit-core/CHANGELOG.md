# @patchbay-nebius/audit-core

## 0.17.2 (2026-12-26)

### Fixed
- **OAUTH-REVOCATION-002 fired on servers that only have public clients.**
  A revocation endpoint without client authentication was reported as
  medium whenever `authorization_code` or `refresh_token` was among the
  grants. A server that declares `"none"` as its only token-endpoint auth
  method and has no `client_credentials` grant serves public clients only
  (authorization code with PKCE, the usual MCP shape). RFC 7009 asks for
  client authentication from confidential clients, so for these servers
  the endpoint is correct and the check now stays silent. It still fires
  when the token endpoint accepts a client secret, or does not declare its
  auth methods. Found on a scan a server operator asked for.

## 0.17.1 (2026-12-26)

### Changed
- **IDENTITY-001 reports the metadata observation at info severity.**
  The check fired medium with high confidence and claimed that an
  authorization server without `urn:ietf:params:oauth:grant-type:token-exchange`
  in `grant_types_supported` could not attribute `tools/call` to an end
  user. Metadata shows only which grants the server lists, not whether
  token exchange is implemented or needed. The finding is now info with
  low confidence, and its title, evidence, fix, docs entry and enriched
  finding metadata state only that the metadata does not list token
  exchange. Firing behaviour is unchanged: silent when metadata is absent
  or the grant is listed. A higher tier that requires evidence of
  shared-agent delegation is a separate follow-up.
  Contributed by Emmanuel Adesina (#129).

## 0.17.0 (2026-12-26)

Two scoring changes. Both move grades, so this is a minor version.

### Changed
- **Each check is charged once.** The score used to subtract the weight of
  every finding. One poisoned tool description that matched a high and a
  medium pattern of the same check cost 20 points, and a server with
  fourteen shadowed tool names lost 70 points for what is one problem.
  `scoreFindings(findings)` charges each check id once, at its most severe
  finding. Reports list and count every finding as before; `summary` is
  unchanged. New exports: `scoreFindings`, `scoreReport`, `scoredCounts`.
  `score(summary)` stays for stored rows that only kept counts, and
  `overallGrade` takes the findings as an optional third argument.
  Suggested by KHOLINZ (github.com/collinschizaram1-ctrl) in an
  independent review of the scanner.
- **AUTH-001 is critical only when a call was shown to succeed.** An open
  tool list with heavy-write tools and no advertised authentication, where
  no tool was called, was critical. That stated more than the scan saw: a
  server can list its tools openly and ask for an API key on every call.
  It is now high with medium confidence. Critical is kept for a tool call
  without credentials that returned a result.

### Leaderboard
- Rows carry a new optional `scored` field (counts after the
  once-per-check rule) next to the raw `findings` counts. Scores are
  computed from `scored` when present. Rows from earlier sweeps have no
  `scored` field and keep their score until the next sweep.
## 0.16.3 (2026-12-25)

### Fixed
- **SRC-DRIFT-001 asked for a lockfile where there was nothing to lock.**
  "No lockfile" fired for any `package.json`, `pyproject.toml`,
  requirements file or Pipfile without a lockfile next to it, also when
  the manifest declared no dependency at all (a `package.json` holding
  only scripts, a `pyproject.toml` holding only tool configuration). The
  probe now reads the manifest and reports only one that declares at
  least one dependency, and it names that manifest instead of the first
  one in the tree. A manifest that cannot be read or parsed still counts.

### Changed
- **AUTH-001 says what was observed.** When the tool list answers without
  credentials, the server publishes no OAuth metadata and no tool was
  called, the finding was titled "No authentication required". That is a
  claim about `tools/call` the scan had not tested: a server can list its
  tools openly and still ask for an API key on every call. Title,
  evidence and fix now say that the tool list is open, that no
  authentication is advertised and that calls were not tested, and the
  fix names the two ways to settle it. "No authentication required" is
  kept for the case where a call without credentials returned a result.
  Severities are unchanged.

## 0.16.2 (2026-12-25)

### Fixed
- **DISCLOSURE-001 reported the scanner's own path as the server's leak.**
  When the scanner could not write its state directory (read-only file
  system, as on serverless hosts), the error text with its own home path
  went into the probe's `rawErrors`, and DISCLOSURE-001 read it as output
  of the scanned server. Such errors now go to `localErrors`, which no
  check reads. Affected every scan from a read-only host of a server that
  lists tools.

## 0.16.1 (2026-12-25)

### Fixed
- **Probe: servers behind standard OAuth were reported as not reachable.**
  A 401/403 only counted as an MCP authwall when its body looked like
  JSON-RPC. Servers that answer as the MCP authorization spec describes
  (empty body, `WWW-Authenticate: Bearer ... resource_metadata=...`) were
  dropped, mcp.linear.app among them. A bearer challenge now counts as
  well; block pages without one are still ignored.
- **HEADERS-001: no browser-header findings on a bare authwall answer.**
  A 401 with a bearer challenge and no content type was graded like an
  HTML page (missing HSTS, X-Frame-Options, nosniff), which took a server
  that answers by the book from A to C. It is now treated as API-only,
  like a JSON response.

## 0.5.1 (2026-11-10)

0.5.0 was staged on npm but never published (a prior publish attempt
reserved the version without completing). 0.5.1 is the first live
release of the content below.

## 0.5.0 (2026-11-10)

### Added
- **HEADERS-001** (medium). Passive check on the response headers captured
  from the initialize probe. Flags: wildcard CORS combined with
  Access-Control-Allow-Credentials true; missing Strict-Transport-Security
  on HTTPS targets; missing X-Frame-Options with no CSP frame-ancestors
  fallback; missing X-Content-Type-Options nosniff. Aggregates all gaps
  into one finding so the report stays readable.
- **AUDIENCE-002** (critical, opt-in). Catches the early-exit validation
  bug `if (aud && aud !== me) reject` which lets JWTs with no `aud`
  claim through. Opt-in via `--probe-missing-aud=<token>` (CLI) or
  `probeMissingAudToken` (library) or `PATCHBAY_PROBE_MISSING_AUD_TOKEN`
  env var. Needs a validly signed bearer token whose JWT payload has no
  aud claim at all. Follow-up to AUDIENCE-001 raised by community (Issue
  #5). Reference: RFC 9068 Section 4.
- **MANIFEST-002** (critical / medium / low). Classifies a manifest delta
  into breaking (removed tool, removed param, type-narrowed param, enum
  shrunk, param made required), additive (new tool, new optional param),
  and semantic-drift (tool description changed with same shape). Emits
  one finding per non-empty bucket. Complements MANIFEST-001's
  single-line summary with an actionable breakdown.
- **ISS-001** (low). Fires when the authorization-server metadata does
  not set `authorization_response_iss_parameter_supported: true`. MCP
  2026-07-28 SHOULD-requires MCP ASes to send the iss parameter
  (RFC 9207 Section 2.4). Spec notes a future revision is expected to
  upgrade this to MUST.
- `ManifestDeltaKind` gains fine-grained variants emitted alongside the
  coarse `input-schema-changed` kind: `param-added`, `param-removed`,
  `param-made-required`, `param-type-changed`, `param-enum-shrunk`.
  MANIFEST-001 keeps using the coarse kind so its output is unchanged.
- `RemoteProbe.responseHeaders` field exposes the lowercased response
  headers from the first reachable probe response, available to any
  future header-based check without an extra request.
- `RemoteProbe.missingAudProbe` field with `MissingAudProbeResult` type.

## 0.4.1 (2026-11-10)

0.4.0 was staged on npm but never published (a prior publish attempt
reserved the version without completing). 0.4.1 is the first live
release of the content below.

## 0.4.0 (2026-11-10)

### Added
- **RESOURCE-001** (high). Protected Resource Metadata (RFC 9728) check.
  Fires when a server that uses OAuth serves no
  `/.well-known/oauth-protected-resource` document or the document is
  missing a non-empty `authorization_servers` array. MCP authorization
  spec makes RFC 9728 mandatory since revision 2025-06-18 (retained in
  2026-07-28).
- **AUTH-007** (medium). Wrong HTTP status for an invalid bearer token.
  Captures the status the server returns to the existing dummy-bearer
  probe. Fires when that status is not 401 (most commonly 403). Per MCP
  authorization spec revision 2026-07-28: "Invalid or expired tokens
  MUST receive a HTTP 401 response." Includes the WWW-Authenticate
  header in evidence when present. New fields on `RemoteProbe`:
  `invalidTokenStatus`, `invalidTokenWwwAuthenticate`.
- **POISONING-001** (high / medium). Scans tool descriptions and
  input-schema parameter descriptions for prompt-injection payloads.
  High for hidden Unicode (zero-width characters, BOM, bidi overrides,
  Tag characters); medium for imperative role-marker patterns
  (`<SYSTEM>`-style tags, ignore-previous directives, role prefixes,
  markdown system headers).

### Changed
- **AUTH-003** evidence and confidence tightened. Previous wording called
  it a "metadata completeness finding, not a confirmed vulnerability"
  with medium confidence. The current spec (MCP 2026-07-28 security
  considerations) says that when `code_challenge_methods_supported` is
  absent, spec-compliant MCP clients MUST refuse to proceed, so this is
  a login-block for MCP clients even if the server would still enforce
  S256 at runtime for non-MCP clients. Confidence is now high.

## 0.3.4 (2026-11-10)

### Retired
- **AUTH-004.** Verified against RFC 8707, RFC 9728, the IANA OAuth
  Authorization Server Metadata registry, and MCP authorization spec
  revision 2026-07-28: `resource_indicators_supported` is not a defined
  metadata field in any of them. MCP 2026-07-28 explicitly states that
  clients send the `resource` parameter regardless of what the server
  advertises, so absence of this flag conveys nothing. AUTH-004 now
  returns no findings. ID is retained so stored reports keep resolving.
  AUDIENCE-001 (opt-in active probe) remains the authoritative check for
  whether a server validates the `aud` claim.

## 0.3.3 (2026-11-10)

### Fixed
- **AUTH-005.** MCP authorization spec revision 2026-07-28 deprecated
  Dynamic Client Registration (RFC 7591) in favor of Client ID Metadata
  Documents. Previous AUTH-005 fired high whenever `registration_endpoint`
  was missing, which is now a false positive against spec-conform CIMD-only
  servers. New logic:
  - pass when `client_id_metadata_document_supported: true` is advertised
  - info (no grade hit) when only `registration_endpoint` is advertised:
    "DCR used but deprecated per MCP 2026-07-28, consider adding CIMD"
  - high only when neither mechanism is advertised

## 0.3.2 (2026-11-09)

### Added
- **AUTH-006.** Active Dynamic Client Registration loopback probe.
  Registers a throw-away client against the authorisation server's
  `registration_endpoint` with `http://127.0.0.1:PORT/callback` and
  `http://localhost:PORT/callback` to verify RFC 8252 §7.3 compliance.
  Fires HIGH when the AS rejects loopback redirect URIs.
  Opt-in via `probeDcrLoopback: true` because it writes to the AS.
  Check idea originally raised in a community dev.to post, filed as
  Issue #4 by Reid Marlow.
- `DcrLoopbackResult` type on `RemoteProbe`
- `probeDcrLoopback` option on `AuditOptions` and `probeRemote`

### Check count: 15 → 16
