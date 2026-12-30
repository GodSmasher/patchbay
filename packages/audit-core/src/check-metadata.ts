import type { FindingVerification } from './types'

/**
 * Per-check metadata that fills in the audit-core 0.12.0 Finding Schema
 * v2 fields when a check does not set them inline. A check's run() can
 * still override any of these per-finding; this table is the default
 * consumers get when the check returns only the legacy (id, severity,
 * confidence, title, evidence, fix, docsUrl) shape.
 *
 * `affectedComponents` is a template, with {{target}} replaced at
 * enrichment time by the TargetSnapshot's `target` string. Checks that
 * already know a more specific component (a tool name, a file path, a
 * header) should set the Finding's `affectedComponents` directly.
 *
 * `reproductionSteps` is a short, concrete recipe a reader can follow
 * to see the same result. Multi-line by convention.
 *
 * `verification` follows the rule: deterministic static reads are
 * source-confirmed; active probes that observed server behaviour are
 * runtime-verified; pattern matches with context-dependent reliability
 * are potential-fp (and the check's own run() should promote them to
 * source-confirmed when the context holds).
 */
export interface CheckMetadata {
  verification: FindingVerification
  affectedComponents: string[]
  reproductionSteps: string
  remediation: string
}

/**
 * Default metadata for every check in ALL_CHECKS. If a new check is
 * added without a row here, the enrichment layer logs a warning and
 * falls back to a conservative generic default.
 */
export const CHECK_METADATA: Record<string, CheckMetadata> = {
  // ===== AUTH posture (RFC 9728 / RFC 8414 metadata reads) =====
  'AUTH-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/mcp', '{{target}}/.well-known/oauth-protected-resource'],
    reproductionSteps: 'POST {"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}} to the MCP endpoint without an Authorization header. If the server returns 200 with a tools array, this finding applies.',
    remediation: 'Require a valid bearer token on every MCP method call. Return 401 with a WWW-Authenticate header pointing at the PRM document (RFC 9728) on unauthenticated requests.',
  },
  'AUTH-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-protected-resource'],
    reproductionSteps: 'GET {{target}}/.well-known/oauth-protected-resource. Check whether the document is served and whether `resource` matches the MCP endpoint.',
    remediation: 'Serve a RFC 9728 Protected Resource Metadata document whose `resource` equals the MCP endpoint and whose `authorization_servers` lists only trusted issuers.',
  },
  'AUTH-003': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-authorization-server'],
    reproductionSteps: 'GET {{target}}/.well-known/oauth-authorization-server. Check `code_challenge_methods_supported`.',
    remediation: 'Add "S256" to `code_challenge_methods_supported` in the AS metadata. S256 is required by OAuth 2.1; plain is not acceptable alone.',
  },
  'AUTH-004': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Retired check — kept in index for schema stability. No reproduction.',
    remediation: 'No action; this check id is retired.',
  },
  'AUTH-005': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-authorization-server'],
    reproductionSteps: 'GET the AS metadata. Check `client_id_metadata_document_supported` and `registration_endpoint`. The finding applies when neither is present, and as an informational note when only `registration_endpoint` is.',
    remediation: 'Support OAuth Client ID Metadata Documents and advertise them with `"client_id_metadata_document_supported": true`. An existing Dynamic Client Registration endpoint (RFC 7591) can stay for older clients.',
  },
  'AUTH-006': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/register (DCR endpoint)'],
    reproductionSteps: 'POST a DCR request with `redirect_uris: ["http://127.0.0.1:PORT/callback", "http://localhost:PORT/callback"]`. If the AS rejects, native/CLI clients cannot complete the authorization code flow.',
    remediation: 'Accept loopback redirect URIs with arbitrary ports per RFC 8252 Section 7.3. These are a requirement, not an option.',
  },
  'AUTH-007': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/mcp'],
    reproductionSteps: 'POST tools/list with Authorization: Bearer patchbay-probe-token. Observe HTTP status and WWW-Authenticate header. Per MCP 2026-07-28 the server must return 401 with a WWW-Authenticate header pointing at the PRM.',
    remediation: 'Return 401 Unauthorized for invalid bearer tokens and include WWW-Authenticate: Bearer resource_metadata="{PRM URL}".',
  },

  // ===== AUDIENCE validation (RFC 8707) =====
  'AUDIENCE-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/mcp (token audience validation)'],
    reproductionSteps: 'Mint a token at the same AS but for a DIFFERENT resource. POST tools/list with it. If the server accepts, it is not checking the `aud` claim.',
    remediation: 'Reject bearer tokens whose `aud` claim does not match this MCP endpoint. Required by RFC 8707.',
  },
  'AUDIENCE-002': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/mcp (token audience validation)'],
    reproductionSteps: 'Mint a token with NO `aud` claim at all. POST tools/list. A naive `if (aud && aud !== me) reject` will let it through.',
    remediation: 'Reject tokens whose `aud` claim is missing entirely. Treat absence as mismatch, not as permission.',
  },
  'JWT-ALG-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/mcp (JWT verifier)'],
    reproductionSteps: 'Forge `header.payload.` where header is {"alg":"none","typ":"JWT"} (base64url) and the signature segment is empty. POST tools/list with Authorization: Bearer <forged>. A verifier that honors header.alg will accept it.',
    remediation: 'Configure the JWT verifier with an explicit algorithm allowlist (e.g. {algorithms: ["RS256"]}) that never includes "none". Reject on alg mismatch before any payload inspection. CVE-2015-9235 class.',
  },
  'JWT-ALG-002': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/mcp (JWT verifier)', '{{authServer}}/.well-known/jwks.json (RSA public key used as HMAC secret)'],
    reproductionSteps: 'Fetch the AS JWKS and pick an RSA signing key. Re-encode it as SPKI PEM. Sign HS256(signingInput, pem) where signingInput is "<base64url header>.<base64url payload>", header = {"alg":"HS256","kid":"<the key id>","typ":"JWT"}. POST tools/list with that bearer. A verifier that does not pin alg per key will accept it.',
    remediation: 'Configure the JWT verifier with an explicit algorithm allowlist that matches the key type. For RSA keys published via JWKS, pin {algorithms: ["RS256"]} (never "HS*"). Most libraries ship this as a required option (jsonwebtoken v9+, PyJWT, jose). CVE-2016-5431 class.',
  },
  'AUDIT-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (HTTP response plane)', '{{target}} (incident response / audit trail)'],
    reproductionSteps: 'POST tools/list to {{target}} and read the response headers. If none of x-request-id, request-id, x-correlation-id, x-amzn-requestid, x-amzn-trace-id, x-trace-id, x-b3-traceid, traceparent, cf-ray, x-vercel-id, x-github-request-id, x-datadog-trace-id, x-cloud-trace-context is present, and the server exposes write-shaped tools, there is no identifier that ties the call to any log line.',
    remediation: 'Emit x-request-id (de facto standard, UUID or hex) or W3C traceparent per response. Available as middleware in every mainstream framework. Log the same identifier alongside every tool invocation so an incident responder can search it after the fact.',
  },
  'SHADOW-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (tool catalog / name namespace)'],
    reproductionSteps: 'POST tools/list to {{target}}. Normalise each tool name by lowercasing and stripping every non-alphanumeric character. If two or more distinct raw names collapse to the same normalised key (e.g. read_file + readFile → readfile), the server exposes a tool-name collision. Clients that route by name cannot pick one deterministically; the model picks by description.',
    remediation: 'Rename the colliding tools so each has a unique canonical form. Pick one casing convention (MCP community default is snake_case) and apply it across the whole tool list. If a duplicate exists as a back-compat alias for an older client, remove it once clients have migrated.',
  },
  'CORS-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (CORS policy on the MCP endpoint)'],
    reproductionSteps: 'Send an OPTIONS pre-flight to {{target}} with Origin: https://attacker.example and Access-Control-Request-Headers: authorization. Read the response. ACAO "null" is sandbox-bypass; ACAH "*" or ACAM "*" paired with ACAC "true" is an incoherent allow-everything policy that ships broken.',
    remediation: 'Replace null and wildcard values with explicit allowlists: ACAO echoes back only real origins that match a server-side allowlist; ACAH enumerates the request headers you actually accept; ACAM enumerates the HTTP methods you actually accept. Remove ACAC "true" where the endpoint is public.',
  },
  'STREAM-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (transport layer)'],
    reproductionSteps: 'Probe {{target}} with the MCP transport-negotiation sequence. If the server only answers on a separate POST endpoint plus a long-lived GET /sse connection (and refuses Streamable-HTTP), it is on the deprecated legacy-SSE transport.',
    remediation: 'Migrate to Streamable-HTTP (MCP spec 2025-06-18). The reference SDKs ship Streamable-HTTP handlers and treat legacy-SSE as back-compat only. Once your known clients have updated, remove the GET /sse endpoint and serve both POST and GET upgrade on one path.',
  },
  'RATE-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (HTTP response plane)'],
    reproductionSteps: 'POST tools/list to {{target}} and read the response headers. If none of ratelimit-limit, ratelimit-remaining, ratelimit-reset, ratelimit-policy, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-ratelimit-used, x-ratelimit-resource, retry-after is present, and the server exposes write-shaped tools, there is no signal for a client to back off against.',
    remediation: 'Emit the draft-ietf-httpapi-ratelimit-headers on every response: ratelimit-limit, ratelimit-remaining, ratelimit-reset. On 429 set retry-after. Available as middleware in nginx (limit_req_zone), Cloudflare Rate Limiting, express-rate-limit, FastAPI slowapi.',
  },
  'IMPERSONATION-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (serverInfo identity)'],
    reproductionSteps: 'Run initialize against {{target}} and read serverInfo.name. Tokenise it on non-alphanumerics and check whether any token EXACTLY matches a reserved brand (openai, github, slack, shopify, ...). If it does, and the name either equals the brand verbatim or carries an "official"/"verified"/"by X" claim, and the host is not a subdomain of one of that brand`s owned apex domains, the server is claiming an identity it does not control.',
    remediation: 'Rename the server so it does not pass itself off as the brand. A legitimate third-party wrapper is fine as "brand wrapper" or "unofficial brand tools"; it is NOT fine as "Official brand" or just "brand". If the server really is run by the brand, host it on one of the brand`s own apex domains.',
  },
  'CACHE-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (HTTP response plane)'],
    reproductionSteps: 'POST tools/list to {{target}} without a token, or GET /.well-known/oauth-authorization-server. If the response is credentials-adjacent (WWW-Authenticate: Bearer, or an OAuth metadata body) and its Cache-Control header does NOT contain "no-store", the response is cacheable by intermediaries. RFC 6749 §5.1 mandates Cache-Control: no-store on token and credential responses.',
    remediation: 'Set Cache-Control: no-store (and optionally Pragma: no-cache for HTTP/1.0 intermediaries) on every response that carries, challenges for, or describes credentials. One-liner in every framework: Express `res.set("Cache-Control","no-store")`, FastAPI `Response(headers={"Cache-Control":"no-store"})`, Go `w.Header().Set("Cache-Control","no-store")`.',
  },
  'OAUTH-REVOCATION-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (authorization server revocation endpoint)'],
    reproductionSteps: 'Fetch the authorization server metadata at {{target}} (/.well-known/oauth-authorization-server). If revocation_endpoint is declared and (A) begins with http://, OR (B) its host differs from the issuer host with no revocation_endpoint_auth_methods_supported declared, OR (C) revocation_endpoint_auth_methods_supported is ["none"] while grant_types_supported includes a confidential-client grant, the revocation path breaks RFC 7009.',
    remediation: '(A) Switch the revocation_endpoint to HTTPS (RFC 7009 §4.1 is mandatory). (B) Host the revocation_endpoint under the same registrable domain as the issuer, or declare revocation_endpoint_auth_methods_supported explicitly so a client knows how to authenticate. (C) Remove "none" from revocation_endpoint_auth_methods_supported when any supported grant is confidential; require client_secret_basic, client_secret_post or private_key_jwt.',
  },
  'DISCLOSURE-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (error-path output)'],
    reproductionSteps: 'POST malformed JSON-RPC to {{target}} and read the response body, or spawn the stdio server and read its stderr on an initialize failure. If the captured text matches any of /home/<user>/, /root/<name>, /Users/<user>/, /vercel/build/, a Node.js `at <sym> (<path>:<n>:<n>)` stack frame, a Python traceback, a process.env.<KEY> reference, or node_modules/, the server leaks state via its error path.',
    remediation: 'Install a global error handler that returns a generic shape (e.g. `{ error: "internal_error", request_id }`) and writes the raw stack only to logs. Express: `app.use((err,req,res,_n) => { res.status(500).json({error:"internal_error"}); logger.error(err) })`. FastAPI: an `@app.exception_handler(Exception)` returning a sanitised JSONResponse. For MCP, wrap tools/* handlers so a thrown exception never bubbles through the JSON-RPC envelope with its .stack attached.',
  },

  // ===== SCOPE hygiene =====
  'SCOPE-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (tool list)'],
    reproductionSteps: 'Call tools/list. If every tool advertises the same scope, destructive tools share the gate with read-only ones.',
    remediation: 'Define per-capability scopes (read, write, admin, …) and assign each tool only the minimum. A write tool and a read tool should not share one scope.',
  },
  'SCOPE-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (tool list)'],
    reproductionSteps: 'Call tools/list. Look for a destructive tool (delete_, drop_, purge_, …) and a read-only tool (get_, list_, read_, …) sharing a scope.',
    remediation: 'Split destructive tools into their own scope so a read token cannot authorise destruction.',
  },

  // ===== SECRET exposure =====
  'SECRET-001': {
    verification: 'source-confirmed',
    affectedComponents: ['source files in the target directory'],
    reproductionSteps: 'Clone the repository, grep the matched path at the matched line. The scanner has been tightened in 0.11.1 to reject product URL slugs, test fixtures and placeholder env values.',
    remediation: 'Rotate the exposed credential immediately. Scrub it from git history with git filter-repo. Add the leaking file to .gitignore. Wire a pre-commit secret scanner (see scripts/precommit-secret-scan.sh in this repo).',
  },
  'SECRET-002': {
    // Verification tier is potential-fp, not source-confirmed. The check
    // matches env-variable NAMES (contains KEY/TOKEN/SECRET/…) and looks
    // for the absence of a refresh_token request call. Neither proves the
    // credential is server-own vs an upstream-API key, so the finding needs
    // human adjudication. source-confirmed was misleading — fixed per
    // external CLI review 2026-12-14.
    verification: 'potential-fp',
    affectedComponents: ['environment-variable usage in the target directory'],
    reproductionSteps: 'Grep the target directory for process.env.<name>. Any env var whose name looks like a secret (contains KEY, TOKEN, SECRET, …) that is used but not declared with a refresh flow is a candidate — but the pattern also matches third-party API keys that legitimately have no refresh (Stripe, Twilio, …), so confirm by inspecting the call site before acting.',
    remediation: 'If this env var is the MCP server\'s own client-facing credential, move to OAuth 2.1 with refresh tokens and rotate at least every 24h — never ship a long-lived API key as the only credential. If it is an upstream-service key (GitHub, Stripe, OpenAI, …), the finding is a false positive on this check and no action is needed. Document the operator setup regardless by adding every secret-shaped env var to .env.example with a placeholder.',
  },

  // ===== TRANSPORT posture =====
  'TRANSPORT-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (URL scheme)'],
    reproductionSteps: 'Inspect the URL scheme. http:// is not acceptable for production MCP endpoints.',
    remediation: 'Serve the MCP endpoint over https:// only. Redirect http:// to https:// at the load balancer or in the framework.',
  },
  'TRANSPORT-002': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (transport negotiation)'],
    reproductionSteps: 'POST {"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}} to the MCP endpoint with the header `Origin: https://attacker.example`. If the server serves the request instead of rejecting it with HTTP 403 or 400, the finding applies.',
    remediation: 'If browser clients can reach this endpoint, validate the Origin header against an allowlist and reject every other origin with HTTP 403. A server-to-server endpoint that no browser calls needs no change.',
  },

  // ===== REDIRECT posture =====
  'REDIRECT-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (redirect behaviour on auth bounce)'],
    reproductionSteps: 'Send a request that would trigger the OAuth bounce. Inspect the Location header for redirect URI reflection vulnerabilities.',
    remediation: 'Register all legitimate redirect URIs with the AS and reject any redirect_uri on /authorize that is not pre-registered.',
  },
  'REDIRECT-002': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/authorize (redirect URI validation)'],
    reproductionSteps: 'POST /authorize with a client_id registered via DCR and a redirect_uri the server has NOT seen before. If the AS issues a code, redirect validation is broken.',
    remediation: 'Validate redirect_uri against the DCR-registered set on every /authorize call. An unregistered redirect must get error=invalid_request, not a code.',
  },

  // ===== PKCE enforcement =====
  'PKCE-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/authorize (PKCE enforcement)'],
    reproductionSteps: 'POST /authorize with no code_challenge parameter. If the AS still returns a code, PKCE is advisory, not required.',
    remediation: 'Require code_challenge on every /authorize request. OAuth 2.1 makes PKCE mandatory, not optional.',
  },
  'PKCE-002': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/authorize (PKCE method)'],
    reproductionSteps: 'POST /authorize with code_challenge_method=plain. If the AS accepts, plain PKCE is still enabled.',
    remediation: 'Disable the "plain" PKCE method. Accept only S256 per OAuth 2.1.',
  },
  'IMPLICIT-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}/authorize (grant type)'],
    reproductionSteps: 'POST /authorize with response_type=token. If the AS returns a token fragment, the implicit grant is still enabled.',
    remediation: 'Remove `token` from response_types_supported. OAuth 2.1 drops the implicit grant entirely.',
  },

  // ===== MANIFEST drift =====
  'MANIFEST-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (tool manifest)'],
    reproductionSteps: 'Compare the current tools/list with the manifest patchbay pinned on the previous run. Any change in tool set, description or schema shows up here.',
    remediation: 'Review the diff. If it is a legitimate server update, re-pin with --trust-current-manifest. If not, investigate — tool manifests are a supply-chain surface.',
  },
  'MANIFEST-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (tool inputSchema)'],
    reproductionSteps: 'Compare per-tool inputSchema against the pinned manifest. Looks for silently added parameters, newly required fields, type widenings, enum shrinks — the fine-grained drift MANIFEST-001 summarises.',
    remediation: 'Audit each schema diff. A silently added "path" or "command" parameter is a classic supply-chain injection vector.',
  },

  // ===== POISONING (hidden instructions in server-provided text) =====
  'POISONING-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (tool descriptions)'],
    reproductionSteps: 'Call tools/list and inspect each tool.description for zero-width characters (U+200B, U+200C, U+200D, U+FEFF), bidi overrides (U+202E, U+2066-2069) and role markers ("<SYSTEM>", "Ignore previous instructions", …).',
    remediation: 'Scrub tool descriptions of invisible Unicode. Never include imperative instructions targeted at the model — descriptions are read as context.',
  },
  'POISONING-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (resources, resource contents, prompts, prompt messages)'],
    reproductionSteps: 'Call resources/list, resources/read on each, prompts/list, prompts/get on each. Scan every text field for the same hidden-Unicode / role-marker patterns as POISONING-001.',
    remediation: 'Audit every resource body and prompt message that gets rendered into the model context. These are instruction-equivalent and must be treated as such.',
  },
  'POISONING-003': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (tool call responses)'],
    reproductionSteps: 'Opt-in with --probe-tool-calls. The scanner calls tools classified as safe (readOnlyHint, no required args) and scans the returned content[].text for the POISONING-001 patterns.',
    remediation: 'Sanitise tool outputs before returning them. A tool whose description is clean but whose body returns `<SYSTEM>...</SYSTEM>` is a classic late-binding injection.',
  },
  'ANNOTATIONS-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (tool annotations)'],
    reproductionSteps: 'Call tools/list. Look for a tool whose name contains a destructive verb (delete_, drop_, purge_) with annotations.destructiveHint set to false, or a write-sounding name with annotations.readOnlyHint set to true.',
    remediation: 'Align annotations with the actual tool behaviour. A destructive tool must set destructiveHint:true. Clients route confirmation prompts on these hints; lying bypasses them.',
  },
  'URITEMPLATE-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (resources/templates/list)'],
    reproductionSteps: 'Call resources/templates/list. Look for filesystem-shaped URI templates (file://, s3://, gs://, ftp, no-scheme) with {path*} unbounded explode or {name} in a path segment.',
    remediation: 'Replace {path*} with a constrained parameter whose value is validated against an allowlist. Never expand user input directly into a filesystem path.',
  },

  // ===== SPEC currency =====
  'SAMPLING-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (advertised capabilities)'],
    reproductionSteps: 'Call initialize. Inspect capabilities. If `sampling` is present, the server still negotiates a capability deprecated in MCP 2026-07-28.',
    remediation: 'Remove the `sampling` capability from the initialize response. The spec removal date is 2027-07-28.',
  },
  'DEPRECATED-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (advertised capabilities)'],
    reproductionSteps: 'Call initialize. If capabilities includes `logging` or `roots`, the server advertises capabilities deprecated in MCP 2026-07-28.',
    remediation: 'Remove `logging` and `roots` from the initialize response capabilities. Hygiene signal; no exploit path, but ages the server to pre-2026-07 revision.',
  },

  // ===== OAUTH posture =====
  'OAUTH-REVOCATION-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-authorization-server'],
    reproductionSteps: 'GET the AS metadata. If `grant_types_supported` includes `refresh_token` but no `revocation_endpoint` is set, leaked refresh tokens cannot be rotated out.',
    remediation: 'Expose a revocation_endpoint per RFC 7009. Wire it to actually invalidate the token in your session store. Refresh tokens without revocation are an incident response dead end.',
  },

  // ===== SUPPLY CHAIN =====
  'SDK-CVE-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}} (server identification)'],
    reproductionSteps: 'Inspect the initialize serverInfo and response headers for SDK version strings. Cross-reference against the KNOWN_CVES table in audit-core.',
    remediation: 'Upgrade the SDK to a version outside the known-vulnerable range. See the referenced CVE for details.',
  },

  // ===== RESOURCE posture =====
  'RESOURCE-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-protected-resource'],
    reproductionSteps: 'Read the PRM document. The `resource` value must equal the MCP endpoint URL. A mismatch misdirects clients to the wrong audience.',
    remediation: 'Set `resource` in the PRM to the exact MCP endpoint URL, matching what you expect in the `aud` claim of accepted bearer tokens.',
  },

  // ===== HEADER hygiene =====
  'HEADERS-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}} (response headers)'],
    reproductionSteps: 'Inspect the response headers on the first reachable request. Flags missing HSTS, X-Frame-Options, X-Content-Type-Options, overly permissive CORS, and credentialled wildcard origins.',
    remediation: 'Add HSTS, X-Frame-Options: DENY, X-Content-Type-Options: nosniff, and a strict CORS origin list. Never pair access-control-allow-origin: * with access-control-allow-credentials: true.',
  },

  // ===== Token exchange metadata =====
  'IDENTITY-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-authorization-server'],
    reproductionSteps: 'GET {{target}}/.well-known/oauth-authorization-server. Read `grant_types_supported`. If the document is served and the list does not include `urn:ietf:params:oauth:grant-type:token-exchange`, the finding records that metadata observation at info severity. The token endpoint is not called, so the finding does not show whether token exchange is implemented or needed.',
    remediation: 'No change is required unless the authorization server supports RFC 8693 token exchange. If it does, add `urn:ietf:params:oauth:grant-type:token-exchange` to `grant_types_supported` in the metadata so clients that discover grants from that field can see it.',
  },
  'IDENTITY-002': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-authorization-server'],
    reproductionSteps: 'GET {{target}}/.well-known/oauth-authorization-server. If `grant_types_supported` includes `urn:ietf:params:oauth:grant-type:token-exchange` AND `token_endpoint_auth_methods_supported` is present and contains only `"none"`, the token endpoint will mint tokens for any asserted `sub` without authenticating the client.',
    remediation: 'Require client authentication on the token endpoint. Use `client_secret_basic`, `client_secret_post`, `private_key_jwt`, or `tls_client_auth`. Public MCP clients that cannot keep a secret should use `tls_client_auth` with per-agent mTLS certificates or `private_key_jwt` with a per-agent key — not `none`.',
  },

  // ===== ISS parameter =====
  'ISS-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}/.well-known/oauth-authorization-server'],
    reproductionSteps: 'GET the AS metadata. Check `authorization_response_iss_parameter_supported`. If false or missing, clients cannot defend against mix-up attacks per RFC 9207.',
    remediation: 'Set authorization_response_iss_parameter_supported to true and include the `iss` parameter in authorization responses.',
  },

  // ===== Novel positive patterns (info-level signals, not defects) =====
  'AUTHORITY-ATTESTATION-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'POST /initialize and inspect response headers for `X-MCP-Authority: did:…`, `Link: ... rel="authority-attestation"`, or `Link: ... rel="mcp-manifest"`. Present signals indicate the server advertises off-chain authority attestation.',
    remediation: 'No action required. This is a positive signal surfaced for operators who may want to expose it in client UIs.',
  },
  'DUAL-RESOURCE-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}', '{{target}}/.well-known/oauth-protected-resource'],
    reproductionSteps: 'POST tools/list with an invalid bearer; capture the WWW-Authenticate header. Parse `resource_metadata=` / `authorization_uri=`. GET {{target}}/.well-known/oauth-protected-resource. If the two sources point at different hosts for the resource, or disagree on the authorization server, this finding applies.',
    remediation: 'Make both discovery paths return the same authorization-server set. Either strip `resource_metadata=` from the WWW-Authenticate challenge, or point it at the exact URL of the well-known PRM. Remove stale PRM artefacts from a previous auth provider.',
  },
  'SESSION-BINDING-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'POST two independent `initialize` requests to {{target}}. Capture the `Mcp-Session-Id` header on each response. If both headers carry the same value, the server is reusing one session; if the values are distinct but shorter than 22 base64-safe characters, session IDs are below the 128-bit entropy floor.',
    remediation: 'Generate a fresh, cryptographically-random session ID (16+ bytes) on every initialize. Bind the session ID to the principal that created it (bearer, mTLS cert, or a fresh nonce), and reject any request whose session ID was not issued to the presenting principal. Related to CVE-2026-52869.',
  },
  'UPSTREAM-IDENTITY-BYPASS-001': {
    verification: 'runtime-verified',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'POST tools/list to {{target}} with ONLY an `X-Upstream-User: admin` header (or X-Forwarded-User / X-Remote-User / X-User-Id / X-Authenticated-User) and no Authorization. If the server normally requires a bearer (401 on missing Authorization) but returns 200 on this request, the forged identity is being honored. See CVE-2026-110278 and CVE-2026-110279 (IBM ContextForge, CVSS 9.8).',
    remediation: 'Strip identity-asserting headers at ingress, or explicitly ignore them in the auth layer. Identity MUST come from a verified bearer, mTLS cert, or an upstream proxy credential the client cannot influence. If a trusted proxy legitimately injects such headers, pin that proxy by IP and strip the headers on every other path.',
  },

  // ===== SRC (hosted repo-scan) =====
  'SRC-SHELL-001': {
    verification: 'potential-fp',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Open the file at the line reported. Confirm that (1) the file registers an MCP tool, resource or prompt handler (e.g. `server.tool(`, `@mcp.tool`, `setRequestHandler(CallToolRequestSchema`), (2) the shell sink\'s first argument is dynamic (a template literal, f-string, concatenation or variable), and (3) the interpolated identifier is reachable from a `tools/call` params field. A hit in build, setup or command-line code (scripts/, cli/, wizard/, setup/, codemod/, evals/, install and release scripts) is reported at low and is not a tool-handler bug.',
    remediation: 'Switch to an argv-list API: `child_process.spawn` / `execFile` with the binary first and arguments as discrete array elements (Node), or `subprocess.run([...], shell=False)` / `asyncio.create_subprocess_exec(*argv)` (Python). If a shell is unavoidable (pipes, redirects), wrap every dynamic value with `shell-quote` (Node) or `shlex.quote` (Python) and validate against a strict allow-list first.',
  },
  'SRC-DEP-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Open the manifest file at the reported path (`package.json`, `pyproject.toml`, `requirements*.txt`). If the finding names a lockfile-resolved version, inspect the lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `uv.lock`, `poetry.lock`) to confirm the version is inside the CVE\'s vulnerable range. If only the declared spec is named, no lockfile was found next to the manifest; a fresh install could resolve the range to a patched version.',
    remediation: 'Upgrade the named dependency to the patched release named in the fix field, lockfile included (run `npm install` / `uv lock --upgrade-package <name>` / `poetry update <name>`). For long-lived deployments, add a CI check that rejects a resolved version inside the vulnerable range on every dependency update.',
  },
  'SRC-GIT-SECRET-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Run `git show <sha>` with the full commit hash named in the evidence. The reported pattern (openai-key, aws-access-key, github-token, slack-bot-token, or generic-hex-secret) will appear on a `+` line in the diff for the named path. The token is no longer in the current HEAD, so `grep` over the working tree will not find it — only the history scan does.',
    remediation: 'Rotate the credential first (assume it is public the moment it was pushed). Then rewrite history to drop the value from every reachable commit — `git filter-repo --invert-paths --path <file>` or BFG — and force-push. Have all collaborators re-clone; stale clones and any CI run logs still carry the leak until the retention window expires. For GitHub, ask Support to purge cached views of the affected commits.',
  },
  'SRC-DRIFT-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Per-commit drift: run `git show <sha> --name-status` with the full commit hash named in the evidence. The named manifest file will appear with a Modified (M) status; no lockfile for the same ecosystem will appear. Missing-lockfile: run `git ls-tree -r HEAD --name-only | grep -E "(package-lock|pnpm-lock|yarn\\.lock|bun\\.lock|poetry\\.lock|uv\\.lock|pdm\\.lock|Pipfile\\.lock|constraints\\.txt)"` at the repo root and confirm no result.',
    remediation: 'Re-run the ecosystem\'s install locally so the lockfile is regenerated to match the manifest edit (`npm install`, `pnpm install`, `uv sync`, `poetry lock --no-update`, `pip-compile`), stage the updated lockfile and either amend the drifting commit or push a follow-up commit. Add a CI check that fails when a commit changes a manifest without the paired lockfile. For a repo with no lockfile at all, generate and commit one — a one-time cost that stops future drift being silent.',
  },

  'SRC-COVERAGE-001': {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'List the source files in the target with `git ls-files` (or the equivalent directory walk) and compare their extensions with the finding. The count and example paths match files the directory probe saw. Working-tree source checks only read TypeScript, JavaScript and Python, so the listed unread languages were skipped before their contents were read. This is a coverage statement, not a vulnerability.',
    remediation: 'No code change is required. The finding is informational and does not reduce the score. Run each listed language\'s own linters and dependency audit alongside patchbay, or keep the MCP server implementation in TypeScript, JavaScript or Python if you want working-tree source checks to cover it.',
  },

  // ===== META =====
  'PROBE-001': {
    verification: 'potential-fp',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Scanner-side marker, not a finding on the target. Fires in three shapes: (a) server did not respond to any request (timeout, TLS failure, DNS, non-MCP response), (b) server responded but no MCP initialize, no tools/list and no /.well-known/oauth-* succeeded (probably a different transport or a non-root path), (c) server is auth-walled and patchbay has no credentials.',
    remediation: 'Follow the specific fix on each finding: for an auth-walled server re-run with --auth=<bearer> or --auth-header or `patchbay-audit oauth <url>`; for an opaque reachable server pass --json to inspect the raw snapshot and verify the transport / path; for a hard-unreachable host re-run from a network that can reach it and confirm the server is up. There is no server-side action required by this finding itself.',
  },
}

export function resolveCheckMetadata(checkId: string): CheckMetadata {
  const m = CHECK_METADATA[checkId]
  if (m) return m
  // Sub-findings such as RESOURCE-001.5 or HEADERS-001.7 share the entry of
  // their check.
  const base = CHECK_METADATA[checkId.replace(/\.\d+$/, '')]
  if (base) return base
  return {
    verification: 'source-confirmed',
    affectedComponents: ['{{target}}'],
    reproductionSteps: 'Re-run the scan against the same target; the evidence above names what was observed.',
    remediation: 'See the fix on the finding and the linked documentation.',
  }
}
