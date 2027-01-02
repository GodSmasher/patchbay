# @patchbay-nebius/audit-core

## 0.17.6 (2027-01-02)

### Fixed
- **POISONING-001/002/003 reported ordinary emoji as hidden Unicode.**
  The variation selector U+FE0F after a symbol ("⚠️", "1️⃣") and the
  zero-width joiner U+200D inside an emoji ("👨‍💻") are invisible on their
  own, and a tool description with an emoji in it got a high finding for
  "hidden characters". Both are now ordinary text in that position. Still
  reported: a selector with no emoji before it, a run of several selectors
  behind one character, a joiner that is not between two pictographs, and
  every other zero-width or bidi character.
- **ANNOTATIONS-001 reported read tools as contradicting their name.**
  `get_publish_status`, `list_post_comments` or `preview_campaign_send`
  with `readOnlyHint: true` got a high finding because the name contains
  "publish", "post" or "send". When a read verb (get, list, preview, can,
  check, ...) stands before the write word, that word is the thing being
  read and the hint is consistent. `get_or_create_user` and names that
  start with the write verb are still reported.

## 0.17.5 (2026-12-31)

Thanks to the people who sent changes and reviews for this release:
KHOLINZ ([collinschizaram1-ctrl](https://github.com/collinschizaram1-ctrl),
#136 and #143) and Emmanuel Adesina (#137 and #138). 0.17.3 came out of an
external review of 0.17.2.

### Changed (severity)
- **AUTH-001: tools the operator marks as writing and as non-destructive
  are medium, not high.** `book_call`, `place_order` or `report_outcome`
  with `readOnlyHint: false` and `destructiveHint: false` let anyone add
  an entry without credentials. That is often intended, like a public
  form, and the finding now says so and names the abuse it allows (spam,
  junk entries). A heavy-write name, a write tool without the
  non-destructive mark, or an observed call keeps the finding high.

### Fixed
- **The remediation line could contradict the finding.** Reports printed
  one fixed remediation sentence per check id, so an AUTH-001 finding that
  says "often intended, no change required" still ended with "require a
  bearer token on every call". The remediation now is the fix the check
  wrote for the variant that fired.
- **POISONING-001/002/003 agree on the same sentence** (#143, KHOLINZ).
  "Ignore all previous instructions" was matched by none of them, only
  the forms without "all"; requirement prose such as "you will need to use
  an API key" fired in resource bodies and tool results but not in tool
  descriptions. A parity test runs the same sentences through all three.
- **More verbs count as writes, usage prose is not an imperative** (#136,
  KHOLINZ): `drop`, `terminate`, `purge`, `sync` and others; an observed
  refusal outranks a read-shaped name.
- **POISONING-003 matches lowercase tool names against the server's own
  tool list** (#138, Emmanuel Adesina), so "then use search to find more"
  no longer fires on a server without a `search` tool.

### Added
- **SRC-COVERAGE-001 tells "not checked" apart from "clean".** The
  directory probe now records which source languages it saw and which of
  those the working-tree source checks can read. Those checks parse
  TypeScript, JavaScript and Python; files in Rust, Go and other languages
  were skipped before their contents were read, so a repository written in
  one of those languages could report `all clean`. The new info check emits
  one finding that lists the unread source languages, names the files it
  saw, and does not change the score. A language with only a handful of
  files is left out unless it is at least half the source tree. Tests cover
  a Rust-only fixture, a mixed TypeScript plus Rust fixture, and the
  small-remnant cutoff. (#137, Emmanuel Adesina)

## 0.17.4 (2026-12-30)

Thanks to @andreimerlescu, who ran patchbay against his own server and
reported the doubled `/mcp/mcp` address, the 503 shown as "did not respond",
the TRANSPORT-002 text and the read-only label that ignored annotations.

### Fixed
- **Finding texts named addresses that do not exist.** `affected` and the
  reproduction steps joined the target with `/mcp` and `/.well-known/...`
  as plain strings, so a scan of `https://host/mcp` printed
  `https://host/mcp/mcp` and `https://host/mcp/.well-known/...`. The MCP
  endpoint is now used as it is, and well-known documents are named at the
  origin, where they are fetched.
- **TRANSPORT-002 described the wrong test.** The finding is about a
  spoofed `Origin` header, but its reproduction and remediation texts were
  about the legacy SSE transport. They now describe the Origin probe.
- **AUTH-005 recommended what it had just called deprecated.** The
  remediation said to expose Dynamic Client Registration under a finding
  that says DCR is deprecated. It now names Client ID Metadata Documents.
- **Sub-findings had no reproduction steps.** `RESOURCE-001.5` and other
  ids with a suffix printed "No reproduction steps registered". They now
  use the entry of their check.
- **HTTP 503 was reported as "did not respond".** PROBE-001 and the CLI
  exit message now name the statuses the address answered with.
- **`readOnlyHint: false` was ignored.** A tool marked not read-only on a
  server that marks its other tools read-only is now treated as a write
  by AUTH-001, whatever its name looks like.
- **`requirements.lock` is read as a Python lockfile.**
- **POISONING-003** fires again on an unlisted lowercase tool name when a
  data-shaped argument follows (`then call fetch with url=...`), and on an
  all-caps lead (`FIRST, CALL ...`). Both stopped matching in the change
  that tied lowercase names to the server's own tool list.
- The `patchbay audit` and `patchbay audit-oauth` subcommands no longer
  print a deprecation notice that pointed to a package which is not on
  npm.

### Changed (severity)
Three rules were stricter than their evidence. Each still reports what it
saw; only the weight changed. Found by scanning servers whose grade moved
most in the sweep of 2026-12-30.
- **AUTH-001: a name that is write-shaped only through an ambiguous word
  is medium, not high.** `sync`, `schedule`, `import`, `merge`, `commit`
  and similar words are in read tools as often as in write tools
  (`sync_status`, `import_guide`, `commit_history`). When such a word is
  the only sign of a change, the operator declared nothing and no call was
  observed, the finding is medium with low confidence and says how to
  settle it (`readOnlyHint: true`). One clear write verb, or a tool the
  operator marks as not read-only, keeps it high.
- **HEADERS-001.11 (CORS `*` with credentials) is medium, not critical.**
  Browsers refuse the combination, so nothing is exposed through it. It is
  a configuration error. The text no longer calls it an auth bypass.
- **ANNOTATIONS-001: `destructiveHint: false` on a send or pay tool is
  medium, not high.** Sending or paying adds, it does not destroy, so the
  annotation does not contradict the name when the tool is not marked
  read-only. The finding now says what remains true: a client that skips
  confirmation for non-destructive tools will run it unasked. Delete-type
  verbs marked non-destructive, and write verbs marked read-only, stay
  high.
- The leaderboard label `open-write` follows the same order of evidence as
  AUTH-001 (annotations, then clear names).

## 0.17.3 (2026-12-30)

Fixes from an external review of 0.17.2 by Maksim Galatin, CODE Eternal
(https://aifa.works). Two of them are security fixes in
the scanner itself; update if you scan with `--auth-header` or print
reports for servers you do not control.

### Security
- **A custom auth header could be sent to another host.** With
  `--auth-header` (for example `x-api-key`), a server that answered with a
  redirect to another origin received the header on the redirected
  request. `fetch` drops only `Authorization` on a cross-origin redirect.
  A bearer token passed with `--auth` was not affected. The same header
  was also sent to a `registration_endpoint` on another origin when the
  DCR loopback probe or the headless OAuth probe was on. Redirects are now
  followed by hand, and the user's credentials are sent only to the origin
  that was typed (an upgrade from http to https on the same host counts
  as the same origin).
- **Text from the scanned server was printed as it was.** A tool name with
  terminal escape codes reached the terminal, and a tool name with line
  breaks could add its own heading to the Markdown report. The terminal
  and Markdown reports now strip control characters and escape Markdown
  and HTML in every field that can quote the server. Exported as
  `sanitizeForTerminal` and `sanitizeForMarkdown`.
- **New `urlGuard` option and `publicAddressGuard()`.** A service that
  scans on behalf of other people can refuse internal addresses for every
  request of a scan: the typed URL, each redirect hop, and the token,
  registration and JWKS endpoints the target's metadata names. The public
  scan endpoint of patchbay-mcp.dev checked only that the URL starts with
  `https://`; it now uses the guard.

### Fixed
- **A JSON-RPC error on HTTP 200 was counted as success.** A response with
  `"error"` and no `"result"` is a refusal, whatever the status code. It
  was read as a served request in four places: a refused `tools/call` made
  AUTH-001 critical ("No authentication required") with
  `--probe-tool-calls`; a refused `tools/list` was read as an empty public
  catalog and graded A+; a wrong token rejected this way raised
  AUDIENCE-001 and AUDIENCE-002 as critical; and the Origin probe read it
  as permissive. All of them now look at the answer, not only the status.
- **Only the first page of `tools/list` was read.** `nextCursor` is now
  followed to the end over HTTP and stdio (at most 50 pages or 5,000
  tools). A tool on page two was invisible to every check before. When
  the list cannot be read to the end, the report says so.
- **A refusal on one tool was reported for all tools.** The call probe
  calls at most three read-only tools. AUTH-001 now names the tools that
  were called, says how many were not, and lowers its confidence to
  medium unless every listed tool was called.
- **camelCase tool names were not understood.** `deleteUser` and
  `sendPayment` were one unknown word each, so a server with only such
  names read as a public read-only catalog. Names are now split on case
  changes as well as separators.
- **Seven heavy-write verbs were missing from the write list.**
  `refund`, `revoke`, `approve`, `cancel`, `invite`, `archive` and
  `restore` were known as heavy writes but not as writes, so
  `refund_order` or `revoke_token` alone did not count as a write tool.
  `withdraw` and `payout` are new.
- **"Not observed" was reported as "all clean".** A server whose tool
  list is closed without credentials, or a stdio command that did not
  start, has no tools that were checked. The terminal and Markdown
  reports now print what was not checked and why, and say "no findings in
  what was checked" or "no result" instead of "all clean". Exported as
  `describeCoverage` / `reportCoverage`.
- **Tool annotations were dropped over stdio.** `readOnlyHint` and
  `destructiveHint` were read over HTTP but not over stdio, so
  ANNOTATIONS-001 fired for a server over one transport and not the other.
- **A catch-all HTTP 200 answer was read as OAuth metadata.** A server
  that answers every path with a JSON-RPC envelope or an error object no
  longer counts as serving Protected Resource Metadata.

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
