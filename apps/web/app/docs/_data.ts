import gradeStats from '../../public/dashboard/grade-stats.json'

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'

export interface DocEntry {
  id: string
  title: string
  severity: Severity
  oneLiner: string
  whatItMeans: string
  howToFix: string
  spec?: string
  specUrl?: string
}

export const DOCS: DocEntry[] = [
  {
    id: 'auth-001',
    title: 'No authentication required',
    severity: 'critical',
    oneLiner: 'Server returns tools/list without any credential. Severity depends on what the tools do: critical for heavy writes, high for ambiguous mutations, info for a documented public read-only posture.',
    whatItMeans: `patchbay audit calls the server's tools/list endpoint without any Authorization or x-api-key header. If the server returns a tool list, no authentication is being enforced. What that means depends on context, so AUTH-001 fires on a three-tier severity shape rather than a flat critical:

  critical  server has heavy-write tool names (send_/delete_/charge_/update_/create_) and requires no auth.
  high      server has scaffolding or ambiguous-mutation tool names (start_/run_/execute_/init_) and requires no auth — the scanner cannot prove without issuing a destructive call whether these alter third-party state.
  info      server declares a legitimate public posture, one of five ways:
              · publishes /.well-known/ai-catalog.json saying "no-auth by design"
              · serves /.well-known/oauth-protected-resource with no authorization_servers and no bearer_methods_supported (RFC 9728 signal for public read-only)
              · every tool carries annotation readOnlyHint: true and none carries destructiveHint: true
              · auto-detected read-only catalog (every tool name is read-shaped: get/list/search/fetch/read/query/show/describe/view/lookup/find/inspect/explain, no write tokens)
              · host matches a platform-IAM pattern where the auth layer is transport-level, not MCP bearer (*.googleapis.com, *.amazonaws.com, *.azure.com); tools/list is public discovery, tools/call enforces IAM out of band

An AUTH-001 hit in the checkCounts on /audit therefore does NOT mean "auth gap" — it means "the check evaluated this server and emitted a finding", and the vast majority of fires on an open-source MCP registry land in the info tier. The actual auth-gap number is the sum of critical + high fires. On the ${gradeStats.capturedAt.slice(0, 10)} full-registry sweep, that was ${gradeStats.authGap.total.toLocaleString('en-US')} of ${gradeStats.reachable.toLocaleString('en-US')} reachable servers (${((gradeStats.authGap.total / gradeStats.reachable) * 100).toFixed(1)} %).`,
    howToFix: `For a critical or high finding: require OAuth 2.1 bearer tokens on initialize and tools/*. Serve /.well-known/oauth-protected-resource pointing to an authorization server and reject unauthenticated calls with 401. For an info finding: no action needed if the posture is in fact public read-only. If any tool mutates state, declare the posture via /.well-known/ai-catalog.json (if the server is intentionally public) or rename the tool to carry a write verb so the check re-classifies to high or critical.`,
    spec: 'MCP authorization spec (2025-06-18)',
    specUrl: 'https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization',
  },
  {
    id: 'auth-002',
    title: 'Static credential accepted, no OAuth discovery',
    severity: 'critical',
    oneLiner: 'Server accepts bearer or API-key auth but serves no .well-known OAuth metadata.',
    whatItMeans: `The server accepts an Authorization: Bearer or x-api-key header (patchbay confirmed this with a probe token that returned 2xx), but neither /.well-known/oauth-protected-resource nor /.well-known/oauth-authorization-server is served. MCP clients that follow the spec cannot negotiate PKCE, scopes or resource indicators. They have to be configured out of band with a static credential.`,
    howToFix: `Replace static credentials with OAuth 2.1. Publish discovery metadata at the two well-known paths so clients can auto-configure. Support PKCE with S256, resource indicators (RFC 8707) and dynamic client registration (RFC 7591).`,
    spec: 'MCP authorization spec (2025-06-18)',
    specUrl: 'https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization',
  },
  {
    id: 'auth-003',
    title: 'PKCE S256 not advertised',
    severity: 'high',
    oneLiner: 'OAuth metadata exists but code_challenge_methods_supported does not include "S256".',
    whatItMeans: `OAuth 2.1 requires PKCE with S256 for all authorization code flows. The authorization server metadata at /.well-known/oauth-authorization-server either lacks the code_challenge_methods_supported field or lists only "plain". Clients cannot discover whether S256 is supported, so interoperable OAuth 2.1 flows cannot be established automatically. Confidence is medium: the server may enforce S256 at runtime without advertising it. This finding is about metadata completeness.`,
    howToFix: `Set "code_challenge_methods_supported": ["S256"] in your authorization server metadata response. Enforce S256 server-side on all authorization code requests; reject "plain" and absent code_challenge values.`,
    spec: 'RFC 9126 §5.2 (OAuth 2.1 PKCE)',
    specUrl: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13',
  },
  {
    id: 'auth-004',
    title: 'Retired: resource indicators flag in OAuth metadata',
    severity: 'info',
    oneLiner: 'OAuth metadata does not advertise "resource_indicators_supported": true.',
    whatItMeans: `This check was retired on 2026-11-10 and no longer runs. Reports created before that date are shown without it. It looked for "resource_indicators_supported": true in the authorization server metadata. That field is not defined by RFC 8707, it is not in the IANA registry of authorization server metadata and the MCP authorization spec does not mention it. The spec tells clients to send the "resource" parameter whether or not the server announces support. A server without this flag can be fully compliant.

What actually matters is whether the server binds tokens to its own audience and rejects tokens issued for another resource. Metadata cannot show that. The AUDIENCE-001 probe tests it directly.`,
    howToFix: `No fix is required for this finding on its own. Make sure the authorization server accepts the "resource" parameter on authorization and token requests (RFC 8707) and that the MCP server validates the audience of every token. Then confirm it with the AUDIENCE-001 probe.`,
    spec: 'RFC 8707',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc8707',
  },
  {
    id: 'auth-005',
    title: 'No client registration mechanism advertised',
    severity: 'high',
    oneLiner: 'OAuth metadata is served but offers neither Client ID Metadata Documents nor a "registration_endpoint".',
    whatItMeans: `An MCP client needs a client_id before it can start the OAuth flow. The MCP authorization spec (2026-07-28) names three ways to get one: Client ID Metadata Documents, pre-registration and Dynamic Client Registration (RFC 7591). Metadata documents are the recommended route. Dynamic registration is deprecated but still allowed.

This finding is high when the server metadata advertises neither "client_id_metadata_document_supported": true nor a "registration_endpoint". Third party clients then have no automatic way in and every one of them has to be registered by hand.

If the server only offers dynamic registration the finding is reported at info level and does not affect the grade. A server that supports metadata documents passes.`,
    howToFix: `Support Client ID Metadata Documents and advertise "client_id_metadata_document_supported": true in authorization server metadata. For older clients also expose a Dynamic Client Registration endpoint (RFC 7591): POST /register accepts client metadata and returns a client_id. Advertise it as "registration_endpoint".`,
    spec: 'MCP authorization spec (2026-07-28), client registration',
    specUrl: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization',
  },
  {
    id: 'auth-006',
    title: 'Authorization server rejects loopback redirect URIs',
    severity: 'high',
    oneLiner: 'Dynamic Client Registration refused "http://127.0.0.1:PORT/callback" and "http://localhost:PORT/callback" as redirect URIs.',
    whatItMeans: `Native and CLI MCP clients (Claude Code, Claude Desktop, editor integrations) finish the OAuth authorization code flow by listening on a local port and using a loopback redirect URI such as http://127.0.0.1:53124/callback. The port is picked by the operating system at request time, so it is different on every login. RFC 8252 §7.3 says the authorization server MUST allow any port for loopback IP redirect URIs for exactly this reason.

This finding fires when patchbay tried to register a client with loopback redirect URIs and the registration endpoint rejected them. For users the symptom is a login that hangs or errors after they click "Allow": the browser flow works, but the client can never receive the callback.

The check is opt-in because it sends a real registration request. Run it with --probe-dcr-loopback. It stays silent if the server has no registration endpoint (see AUTH-005) or if the probe was inconclusive.`,
    howToFix: `Accept loopback redirect URIs in Dynamic Client Registration and at the authorization endpoint: http://127.0.0.1:PORT/callback and http://localhost:PORT/callback, with any port number. Match on scheme, host and path and ignore the port for loopback hosts only. Keep rejecting plain http:// redirect URIs for every non-loopback host.

Re-run to confirm:
  npx -y @patchbay-nebius/agent audit <url> --probe-dcr-loopback`,
    spec: 'RFC 8252 §7.3',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc8252#section-7.3',
  },
  {
    id: 'auth-007',
    title: 'Invalid bearer token returns wrong HTTP status',
    severity: 'medium',
    oneLiner: 'The server rejected a made-up bearer token with a status other than 401.',
    whatItMeans: `patchbay sends one tools/list request with a bearer token that cannot be valid. The MCP authorization spec says invalid or expired tokens must receive HTTP 401. This finding fires when the server rejected the token with a different status. The most common one is 403.

The difference matters to clients. 401 means the token is not good and the client should get a new one. 403 means the token is fine but not allowed to do this. A client that receives 403 for an expired token has no reason to refresh it, so the user sees a permission error where a silent token refresh would have fixed it.

The check stays silent if the server needs no authentication. It also stays silent if the server accepted the made-up token, because that case is AUTH-002.`,
    howToFix: `Return 401 with a WWW-Authenticate header for every request that carries an invalid or expired token. Keep 403 for requests with a valid token that lacks the required scope and send WWW-Authenticate with error="insufficient_scope" there.`,
    spec: 'MCP authorization spec (2026-07-28)',
    specUrl: 'https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization',
  },
  {
    id: 'audience-001',
    title: 'Server accepts cross-audience bearer tokens',
    severity: 'critical',
    oneLiner: 'tools/list succeeded with a bearer token that was minted for a different resource on the same authorization server.',
    whatItMeans: `One authorization server often issues tokens for several resources: your MCP server, an internal API, a sibling product. Each token carries an "aud" (audience) claim naming the resource it was issued for. If your MCP server does not check that claim, a token issued for any sibling resource also works against the MCP server, so whoever holds or can obtain a token for the weakest sibling can call your tools.

Discovery metadata cannot reveal this. No standard metadata field states that a server validates the audience, which is why this check sends a real request.

The check only runs when you supply a probe token with --probe-audience=<token> (or the PATCHBAY_PROBE_AUDIENCE_TOKEN environment variable). Use a token you are entitled to hold, minted for a different resource on the same authorization server. If the probe gets no clear answer, the finding is reported as info ("probe inconclusive") instead of critical.`,
    howToFix: `Validate the "aud" claim on every incoming bearer token. The expected audience is this MCP server's own resource identifier, the value you publish as "resource" in /.well-known/oauth-protected-resource. Reject any token whose audience does not match with HTTP 401.`,
    spec: 'RFC 8707 §2',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc8707#section-2',
  },
  {
    id: 'jwt-alg-001',
    title: 'Server accepts JWT with alg=none (forged unsigned bearer)',
    severity: 'critical',
    oneLiner: 'tools/list succeeded with a bearer token whose JWT header declares {"alg":"none"} and whose signature segment is empty.',
    whatItMeans: `Every JWT carries a header that names the algorithm used to sign it. A verifier that trusts that header, instead of pinning an algorithm server-side, will honor the token's own claim about how it was signed. When the header says "alg":"none", there is nothing to verify — the empty signature matches by definition.

This bug was documented in 2015 (CVE-2015-9235 class) and keeps coming back whenever a library ships a default verifier that honors the token's self-declared algorithm. Any anonymous caller can mint a bearer for any subject by writing the payload themselves and setting alg=none.

MCP's authorization spec requires bearer tokens to be validated per RFC 9068. Section 4 of that RFC mandates that verifiers reject tokens whose alg is not in a server-configured allowlist; "none" is never a valid alg for an access token.

The probe is only run when the server requires authentication (otherwise there is nothing to bypass). It is a single POST that either 401s — the server correctly rejects — or 2xx with a tools/list response, which means the verifier accepts unsigned tokens.`,
    howToFix: `Configure the JWT verifier with an explicit algorithm allowlist that excludes "none". For most identity providers this is {algorithms: ["RS256"]}. Most libraries ship this as a required option (jsonwebtoken v9+, PyJWT, jose). Reject on alg mismatch before any payload inspection. To verify the fix, replay the probe:

  curl -H "Authorization: Bearer eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0.eyJzdWIiOiJ4In0." <endpoint>

A correctly configured server returns 401.`,
    spec: 'RFC 9068 §4',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4',
  },
  {
    id: 'cors-001',
    title: 'CORS policy misconfigured',
    severity: 'high',
    oneLiner: 'The CORS response headers include patterns the Fetch standard rejects at pre-flight (null origin, wildcard headers with credentials, wildcard methods with credentials).',
    whatItMeans: `HEADERS-001.11 catches the single highest-severity CORS bug: Access-Control-Allow-Origin "*" paired with Credentials "true". This check surfaces the next-worst patterns, each shipping as its own finding so an operator can fix them independently.

  1. Access-Control-Allow-Origin: null. The "null" origin is produced by sandboxed iframes, data: URLs and some file:// contexts. Any attacker page can craft it. A server that echoes it back is treating a forgeable identifier as a trusted origin.

  2. Access-Control-Allow-Headers: * paired with Access-Control-Allow-Credentials: true. CORS "*" in the request-headers list behaves like the Origin wildcard: with credentials, browsers reject at pre-flight time, but it is a clear signal of a misconfigured allow-everything policy.

  3. Access-Control-Allow-Methods: * paired with Credentials: true. Same shape as #2, different header.

All three ship as "high" (not "critical") because browsers refuse to actually honor these combinations at request time, so there is no direct auth-bypass today. The signal is of an incoherent policy that trips the first time someone lifts credentials off. Confidence is high: value-match reads of headers.`,
    howToFix: `Replace null and wildcards with explicit allowlists:

  Access-Control-Allow-Origin: https://your-real-app.example   (echo back only matched origins)
  Access-Control-Allow-Headers: content-type, authorization, mcp-session-id
  Access-Control-Allow-Methods: POST, OPTIONS, GET

If the endpoint is truly public and needs no credentials, remove Access-Control-Allow-Credentials instead.`,
    spec: 'Fetch standard CORS section',
    specUrl: 'https://fetch.spec.whatwg.org/#http-cors-protocol',
  },
  {
    id: 'stream-001',
    title: 'Server uses deprecated legacy-SSE transport',
    severity: 'low',
    oneLiner: 'The server was reached via the legacy SSE transport (separate POST plus long-lived GET /sse) instead of the modern Streamable-HTTP transport.',
    whatItMeans: `The MCP spec revision 2025-06-18 introduced Streamable-HTTP (one endpoint, POST for requests, optional GET upgrade to text/event-stream) and marked legacy-SSE as deprecated-but-allowed for backwards compatibility. The 2026-07-28 revision keeps the deprecation in force.

Legacy-SSE has two operational drawbacks the modern transport fixes:

  Connection coupling. The client must maintain a long-lived SSE connection AND a correlated POST channel. Load balancers, ingress controllers and middleboxes break this pair more often than the single-endpoint model.

  Session identity split. Some legacy-SSE implementations tied session identity to the SSE connection id without a server-side Mcp-Session-Id, which is where SESSION-BINDING-001 gets its name. Streamable-HTTP forced the session binding into one explicit header.

Fires low: the server still works for clients that can speak either transport, this is a forward-compat signal, not a vulnerability.`,
    howToFix: `Migrate to Streamable-HTTP. The reference SDKs — official @modelcontextprotocol/sdk, FastMCP, mcp-python — ship Streamable-HTTP handlers and treat legacy-SSE as back-compat only. Once clients you care about have updated, remove the GET /sse endpoint and serve both POST and GET upgrade on the same path.`,
    spec: 'MCP spec revision 2025-06-18 (Streamable-HTTP)',
    specUrl: 'https://modelcontextprotocol.io/specification/basic/transports',
  },
  {
    id: 'rate-001',
    title: 'No rate-limit telemetry header',
    severity: 'low',
    oneLiner: 'The server exposes write-shaped tools but its HTTP response carries no rate-limit header, so clients cannot back off gracefully.',
    whatItMeans: `Automated clients hitting a write endpoint need a signal to back off against. Without one, every client defaults to retrying on failure, which turns an incident into a thundering herd. Operators reviewing logs cannot prove a throttle fired either.

This check reads the response headers and looks for any of the common rate-limit telemetry identifiers:

  draft-ietf-httpapi-ratelimit-headers (standards track):
    ratelimit, ratelimit-limit, ratelimit-remaining, ratelimit-reset, ratelimit-policy

  GitHub / Twitter family (de facto):
    x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-ratelimit-used, x-ratelimit-resource

  429-partner (RFC 7231):
    retry-after

If none is present AND the server exposes at least one write-shaped tool, the finding fires. Severity is low when a heavy-write tool is present (delete, transfer, post, publish, pay, …) and info when only scaffolding writes are present. Confidence is medium: a reverse proxy can strip these, and the scanner sees one response.`,
    howToFix: `Emit the standard rate-limit headers on every response:

  ratelimit-limit: 100
  ratelimit-remaining: 42
  ratelimit-reset: 60

On 429 responses also set retry-after. Most reverse proxies and API frameworks ship this as middleware (nginx: limit_req_zone, Cloudflare Rate Limiting rules, Express: express-rate-limit, FastAPI: slowapi).`,
    spec: 'draft-ietf-httpapi-ratelimit-headers',
    specUrl: 'https://datatracker.ietf.org/doc/draft-ietf-httpapi-ratelimit-headers/',
  },
  {
    id: 'cache-001',
    title: 'Credential-adjacent response missing Cache-Control: no-store',
    severity: 'low',
    oneLiner: "A response that carries, challenges for, or describes credentials ships without Cache-Control: no-store, so a shared proxy or browser cache on the path can retain the token response.",
    whatItMeans: `RFC 6749 §5.1 is explicit about this. Any response that carries tokens, credentials, or OAuth metadata MUST include Cache-Control: no-store. MCP's authorization spec inherits it. Without the directive, an intermediate HTTP cache (CDN edge, corporate proxy, user-agent cache) can keep a 401 challenge, a token body, or a /.well-known/oauth-* response in storage. The follow-on risk is the specific intermediate: a shared cache can hand a credential-adjacent response to an unrelated caller, or serve a stale metadata document that points at a rotated endpoint.

This check is deliberately conservative. It only fires when the captured response is credentials-adjacent, by one of:

  - a WWW-Authenticate: Bearer challenge on the first reachable response,
  - an OAuth authorization server metadata body (oauthAuthServer captured),
  - an OAuth protected-resource metadata body (oauthProtectedResource captured).

If none of those apply, CACHE-001 stays silent. Any other cache posture question belongs to HEADERS-001, which rates the server's general-purpose cache hygiene.`,
    howToFix: `Set Cache-Control: no-store on every credential-adjacent response. The one-liner in every mainstream framework:

  Express:  res.set('Cache-Control', 'no-store')
  FastAPI:  Response(headers={'Cache-Control': 'no-store'})
  Go:       w.Header().Set("Cache-Control", "no-store")
  Rails:    response.headers['Cache-Control'] = 'no-store'

If your server pre-dates HTTP/1.1 intermediaries in the path, also set Pragma: no-cache. Apply it to every route that returns a token, challenges for one, or serves /.well-known/oauth-authorization-server or /.well-known/oauth-protected-resource.`,
    spec: 'RFC 6749 §5.1',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc6749#section-5.1',
  },
  {
    id: 'oauth-revocation-002',
    title: 'AS revocation_endpoint declared but posture violates RFC 7009',
    severity: 'medium',
    oneLiner: 'Authorization server metadata declares a revocation_endpoint, but it is HTTP, or cross-host with no declared client-auth methods, or declares "none" as an auth method while supporting confidential-client grants.',
    whatItMeans: `OAUTH-REVOCATION-001 fires when the AS mints refresh tokens and has NO revocation endpoint. OAUTH-REVOCATION-002 covers the next class of failures: the endpoint is declared but at a location that either breaks the RFC or gives the client no path to use it safely.

Three independent flaws, any of which trips this check:

  (A) revocation_endpoint starts with http://. RFC 7009 §4.1 requires TLS because the endpoint receives tokens in the request body. HIGH severity; the plaintext token on the wire is the whole point of the rule.

  (B) revocation_endpoint is hosted on a different registrable domain than the issuer AND revocation_endpoint_auth_methods_supported is not declared. The spec allows the AS to delegate the endpoint, but without a declared auth contract the client cannot prove ownership of the token being revoked. Any caller who guesses a token value can revoke it, which is a denial-of-service vector against legitimate clients.

  (C) revocation_endpoint_auth_methods_supported contains only "none", and grant_types_supported includes a confidential-client grant (client_credentials, authorization_code, refresh_token). Unauthenticated revocation plus confidential clients means anyone who learns a token can revoke it; the intended authentication was meant to gate this and is bypassed.

The three flaws are reported together under one finding. Severity is "high" when (A) applies, "medium" otherwise.`,
    howToFix: `For each flaw that fires:

  (A) Switch the revocation_endpoint to HTTPS. This is a one-line change in the AS configuration and mandatory per RFC 7009 §4.1.

  (B) Host the revocation_endpoint under the same registrable domain as the issuer (e.g. both under example.com). If you must delegate to another host, declare revocation_endpoint_auth_methods_supported explicitly so a client knows how to authenticate against it.

  (C) Remove "none" from revocation_endpoint_auth_methods_supported whenever any supported grant is confidential. Require client_secret_basic, client_secret_post, or private_key_jwt. A public-only AS (device_code only, no confidential clients) can keep "none".`,
    spec: 'RFC 7009 §2.1 + §4.1',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc7009',
  },
  {
    id: 'disclosure-001',
    title: 'Server error output discloses internal paths or stack frames',
    severity: 'medium',
    oneLiner: 'The server returns, on an error path, strings that identify the filesystem layout, a developer workstation, a Node or Python stack frame, or a process.env reference. OWASP MCP Top 10 MCP03.',
    whatItMeans: `OWASP MCP Top 10 MCP03 covers sensitive information disclosure. The common shape in MCP is an error response that Express or FastAPI would, by default, dress up with the full exception plus its stack trace. A caller who provokes an unhandled error gets back the server's filesystem layout, Node or Python frame paths, environment variable names, or the name of the developer workstation the server was built on.

What we look for in the captured error haystack (rawErrors on a remote probe; stderrSnippet + rawErrors on a stdio probe):

  absolute-posix-home:    /home/<user>/            (dev-box leak)
  absolute-posix-root:    /root/                   (container-root leak)
  absolute-posix-user:    /Users/<user>/           (macOS dev-box leak)
  build-root:             /vercel/build/           (CI build path leak)
  stack-at-anonymous:     at <sym> (<path>:<n>:<n>) (Node.js stack frame)
  stack-file-url:         file:///.../*.mjs         (ESM stack frames)
  python-stack:           File "<path>", line <n>, in <sym>
  environ-dump:           process.env.<KEY>
  node-modules:           node_modules/            (project layout)

Severity is "medium" for any home/root/user/build-root/stack/env hit, "low" when only node_modules/ shows up on its own. Multiple matches in one error are deduplicated by label; one stack trace is one finding, not ten.

We deliberately do NOT fire on /tmp/ or /var/ because scanners, mock servers, and CI fixtures legitimately echo them; the FP cost would outweigh the finding.`,
    howToFix: `Install a global error handler that returns a generic shape to the caller and writes the raw stack only to the server's own logs:

  Express:
    app.use((err, req, res, _next) => {
      logger.error(err)
      res.status(500).json({ error: 'internal_error', request_id: req.id })
    })

  FastAPI:
    @app.exception_handler(Exception)
    async def catch_all(req, exc):
        logger.exception(exc)
        return JSONResponse({ 'error': 'internal_error' }, status_code=500)

  MCP wrappers:
    Catch exceptions inside each tools/* handler so a throw never bubbles
    through the JSON-RPC envelope with .stack attached. Return the error
    as a plain JSON-RPC error object with a sanitised message.

The log line stays attached to a request_id the operator can find; the caller gets back the request_id plus a shape that tells them nothing about the server's filesystem or runtime.`,
    spec: 'OWASP MCP Top 10 MCP03',
    specUrl: 'https://owasp.org/mcp-top-10/',
  },
  {
    id: 'impersonation-002',
    title: 'Server claims a reserved brand it does not own',
    severity: 'high',
    oneLiner: "serverInfo.name claims a reserved brand (OpenAI, GitHub, Slack, Shopify, ...) and the server is not hosted on any of that brand's owned apex domains — the server is passing itself off as something it is not.",
    whatItMeans: `MCP clients and registries index servers by the name the server reports to initialize. Nothing prevents a third party from standing up a server on their own host and calling it "Official OpenAI MCP" — the only thing in the way is a reader noticing. For an LLM operator who adds the server to a registry, the brand name is the trust signal.

This check is strict on purpose. The retired /leaderboard/impersonation surface used Levenshtein distance against a brand list and produced two kinds of false positive we could not iron out: "openaq" (open-air-quality) matched "openai" at distance 1, and legitimate third-party wrappers like "com.hasdata/shopify" matched "shopify" and got flagged. Both are not impersonation.

The rule here is namespace-ownership, with no edit distance:

  1. serverInfo.name is tokenised on non-alphanumerics. Each token must
     EXACTLY match (case-insensitive) a reserved brand name or alias.
     "openaq" is not "openai". "openaide" is not "openai".
  2. The name must either equal the brand verbatim ("OpenAI", "Slack",
     "GitHub") or claim officialness nearby ("official", "verified",
     "by <brand>", "<brand> inc"). A legit third-party wrapper will say
     "Shopify wrapper" or "Unofficial GitHub tools"; those do not fire.
  3. The server host must NOT be one of that brand's owned apex domains
     or a subdomain of one. A server on api.openai.com that calls
     itself "Official OpenAI MCP" is OpenAI, not an impersonator.

A finding means a reader of the server registry would read the brand name and reasonably assume the server is run by the brand. That belief is wrong, and the gap is the attack surface.`,
    howToFix: `Rename the server so it does not pass itself off as the brand:

  OK   "Shopify wrapper (community)"
  OK   "Unofficial GitHub tools"
  OK   "mcp-shopify-adapter"
  NOT  "Official Shopify MCP"       (claims official on a non-shopify host)
  NOT  "Shopify"                    (bare brand on a non-shopify host)
  NOT  "GitHub MCP by GitHub"       ("by GitHub" ownership claim on third-party host)

If the server really IS run by the brand, host it under one of the brand's own apex domains (or a subdomain thereof). That makes the finding go away and gives the registry reader the right trust signal.`,
    spec: 'OWASP MCP Top 10 MCP07',
    specUrl: 'https://owasp.org/mcp-top-10/',
  },
  {
    id: 'shadow-001',
    title: 'Multiple tools share a normalised name (routing ambiguity)',
    severity: 'medium',
    oneLiner: 'Two or more tools on the same server collapse to the same normalised key (e.g. read_file and readFile both normalise to readfile). An MCP client that routes by name cannot pick one reliably.',
    whatItMeans: `MCP clients and the model behind them pick a tool by matching the user's intent against the tool list. Most clients route by exact name first. When two names normalise to the same key, exact match stops working — the client has to fall back to picking by description, and the model behind it picks the one whose description sounds most relevant to the current step.

That is a problem when the collision pairs a read-shape with a write-shape. If a server exposes both delete_user and deleteUser, the model may route "clean up test accounts" to the one with the more encouraging description rather than the one the operator intended. The destructive branch of the pair wins because the model does not see the pair as a pair.

This check normalises each tool name by lowercasing and stripping every non-alphanumeric character:

  read_file   →  readfile
  readFile    →  readfile
  read-file   →  readfile
  ReadFile    →  readfile
  READ.FILE   →  readfile

If two or more distinct raw names in one server's tools/list collapse to the same key, the finding fires. Severity is high when at least one colliding name contains a heavy-write verb (delete, transfer, send, post, publish, cancel, refund, revoke, …) and medium otherwise.

This check only looks inside one server's own tool list. It does not compare one server's names against another server's names and does not match against any brand allowlist.`,
    howToFix: `Pick one casing convention and apply it across the whole tool list. MCP community default is snake_case; whichever you pick, the fix is to remove the duplicates:

  tools:
    - name: read_file     (keep)
    - name: readFile      (remove, was an alias)
    - name: read-file     (remove)

If a duplicate exists on purpose as a back-compat alias for an older client, mark it deprecated in the description and remove it once every client you know of has migrated.`,
    spec: 'OWASP MCP Top 10 MCP09',
    specUrl: 'https://owasp.org/mcp-top-10/',
  },
  {
    id: 'audit-001',
    title: 'No request-id or trace header (tool invocations cannot be audited)',
    severity: 'medium',
    oneLiner: 'The server exposes write-shaped tools but its HTTP responses carry no per-request or per-trace identifier, so operators cannot correlate a specific tool invocation to a log line.',
    whatItMeans: `Every destructive action deserves an audit trail. The minimum ingredient is a per-request identifier that the server returns on its response AND writes alongside the same call in its own logs. With it, an operator who sees "did something call delete_user today?" can grep one id across the whole stack. Without it, they cannot.

This check reads the response headers from the server's first reachable response (the initialize call, or the 401 that fronts auth) and looks for any of the common identifiers:

  x-request-id, request-id, x-correlation-id
  x-amzn-requestid, x-amzn-trace-id, x-trace-id, x-b3-traceid, traceparent, tracestate
  x-cloud-trace-context, x-datadog-trace-id
  cf-ray, x-vercel-id, x-azure-ref, x-github-request-id

If none of those is set AND the server exposes at least one write-shaped tool, the finding fires. Severity is medium when the server has a heavy-write tool (delete, transfer, post, publish, pay, refund, revoke, …) and low when the only write-shaped tools are scaffolding (start_app, run_example, …). Servers with only read-shaped tools are silent, because there is no destructive action to audit.

A reverse proxy can strip headers that the application emitted. That is why confidence is medium — the scanner can only see what crosses the wire.`,
    howToFix: `Emit x-request-id (de facto standard, a UUID or hex string per response) or W3C traceparent (RFC 9411, OpenTelemetry). Most frameworks ship this as middleware:

  Express:   app.use(require("express-request-id")())
  Fastify:   app.register(require("fastify-request-id"))
  Starlette: app.add_middleware(RequestIDMiddleware)
  Go chi:    r.Use(middleware.RequestID)

Then log the same identifier alongside every tool call so a reader can search it after the fact. If a reverse proxy strips the id, add the x-request-id middleware at the edge too.`,
    spec: 'OWASP MCP Top 10 MCP08',
    specUrl: 'https://owasp.org/mcp-top-10/',
  },
  {
    id: 'jwt-alg-002',
    title: 'Server accepts HS256 JWT signed with RSA public key (alg confusion)',
    severity: 'critical',
    oneLiner: 'tools/list succeeded with a JWT whose header declared HS256 but whose signature was computed using the AS\'s RSA public key as the HMAC secret.',
    whatItMeans: `Most authorization servers sign JWTs with RSA and publish the matching public key at a JWKS endpoint. Clients and resource servers download the public key to verify signatures.

If a resource server's verifier does not pin an algorithm per key, an attacker can forge a token that claims {"alg":"HS256"} and sign it by calling HMAC-SHA256 with the public key bytes as the HMAC secret. The buggy verifier, seeing alg=HS256 in the header, calls HMAC-SHA256(publicKey, signingInput) — exactly what the attacker did — and the signature matches.

Classic key-confusion attack: CVE-2016-5431 (python-jose), repeatedly rediscovered — Auth0 2019, node-jsonwebtoken pre-9 defaults, and countless downstream libraries whose "verify" method still honors the header's declared algorithm.

The probe is only run when the server requires authentication, advertises authorization server metadata, and that metadata carries a jwks_uri with at least one RSA signing key. It fetches the JWKS, re-encodes the first RSA key as a PEM, and signs a HS256 JWT using that PEM as the HMAC secret. If the server returns 401, it is correctly pinning algorithms. If it returns 2xx with a tools/list envelope, the verifier is treating the public key as the HMAC secret.`,
    howToFix: `Configure the JWT verifier with an explicit algorithm allowlist that matches the key type. For RSA keys published via JWKS, pin {algorithms: ["RS256"]} (never "HS*"). Most libraries ship this as a required option:

  jsonwebtoken (Node):  jwt.verify(token, key, { algorithms: ["RS256"] })
  PyJWT (Python):        jwt.decode(token, key, algorithms=["RS256"])
  jose (JavaScript):    jwtVerify(token, key, { algorithms: ["RS256"] })

To verify the fix, build a HS256 token using your own RSA public key as the HMAC secret and POST it to tools/list. A correctly configured server returns 401.`,
    spec: 'RFC 9068 §4',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4',
  },
  {
    id: 'manifest-001',
    title: 'Tool manifest changed since last run',
    severity: 'medium',
    oneLiner: 'The set of tools this server exposes is different from the manifest patchbay pinned on an earlier run.',
    whatItMeans: `Approving an MCP server is a one-time decision, but the server can change afterwards. It can add a tool that writes or executes, give an existing read-only tool a new "command" or "path" parameter, or rewrite a tool description so it starts instructing the model. None of that triggers a new approval prompt in most clients.

patchbay pins the tool manifest the first time it audits a server and diffs against it on later runs. Severity follows the most serious change in the diff:
  critical: a new write-shaped tool, or a read tool that gained a write-shaped parameter
  medium: an existing tool's description changed
  low: an input schema changed structurally, or a new read-only tool appeared
  info: a tool was removed`,
    howToFix: `Review the diff in the finding. If every change is expected because you updated the server on purpose, re-pin the manifest:
  npx -y @patchbay-nebius/agent audit <url> --trust

If a change is unexpected, do not re-pin. Check the server's release notes, or the deployment log for a self-hosted server, before you let an agent call it again.`,
  },
  {
    id: 'manifest-002',
    title: 'Manifest change classified',
    severity: 'medium',
    oneLiner: 'The tool manifest changed since the pinned run and this check sorts the change into breaking, additive or semantic drift.',
    whatItMeans: `MANIFEST-001 fires one line when anything in the tool manifest changes. This check is the breakdown. It sorts every change into one of three buckets so a reviewer can tell at a glance whether client code needs to change.

Breaking (critical): a tool was removed, a parameter was removed, a parameter was made required, a parameter's type was narrowed or an enum lost a value. Existing clients will fail.

Semantic drift (medium): the shape is identical but a tool description changed. The schema that a client codes against has not moved, but the text the model reads to plan has. The tool can start behaving differently without any code change on the client side.

Additive (low): a new tool or a new optional parameter appeared. Existing clients keep working.

MANIFEST-001 and MANIFEST-002 fire on the same change. 001 is the single alert, 002 is the detail. The check stays silent when no earlier run was pinned.`,
    howToFix: `For breaking changes treat the server like a major version bump: notify clients or hold until they upgrade. For semantic drift read the description diff and confirm it still matches what the tool actually does. For additive changes no action is needed. In all cases re-pin the manifest with \`--trust\` once the change has been reviewed.`,
  },
  {
    id: 'resource-001',
    title: 'Protected Resource Metadata missing',
    severity: 'high',
    oneLiner: 'The server uses OAuth but serves no usable /.well-known/oauth-protected-resource document.',
    whatItMeans: `Protected Resource Metadata (RFC 9728) is how a client finds out where to log in. The document names the authorization servers that issue tokens for this MCP server. The MCP authorization spec has required it since revision 2025-06-18 and still does in 2026-07-28.

This finding has two shapes. Either the document is not served at all, or it is served without a non-empty "authorization_servers" list. In both cases a client that follows the spec cannot start the login without being configured by hand.

The check only runs on servers that use OAuth, meaning the server required authentication or published authorization server metadata. A server that needs no login is not flagged here.`,
    howToFix: `Serve /.well-known/oauth-protected-resource as JSON. Include "authorization_servers" with at least one issuer URL, the same issuer you publish in your authorization server metadata. Set "resource" to the canonical URL of your MCP endpoint.`,
    spec: 'RFC 9728',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc9728',
  },
  {
    id: 'poisoning-001',
    title: 'Tool metadata contains prompt injection patterns',
    severity: 'high',
    oneLiner: 'A tool description or input schema description contains hidden characters or text that addresses the model.',
    whatItMeans: `MCP clients pass tool descriptions and the descriptions inside input schemas to the model. Whatever stands there is read as context for planning. A description that carries instructions for the model can steer an agent without the user noticing.

The check looks for two things:
  high: characters a person would not see in a catalog, such as zero-width characters, bidirectional overrides and Unicode tag characters
  medium: visible text aimed at the model, such as <system> style tags, role prefixes like "System:", or phrases like "ignore previous instructions"

The medium band works with patterns and can be wrong. A harmless description that says "you must call this tool first" matches too, so read the quoted text before you act on it. The check only sees tools the server lists without credentials. It does not judge what a tool does.`,
    howToFix: `Remove hidden characters from every tool description and schema description and add a check for them to your build. Rewrite flagged descriptions so they say what the tool does for a human reader. If you did not write the flagged text yourself, treat the server as compromised until you know where it came from.`,
  },
  {
    id: 'poisoning-002',
    title: 'Resource content or prompt template contains prompt injection patterns',
    severity: 'high',
    oneLiner: 'A resource body or prompt-template message contains hidden characters or text that addresses the model.',
    whatItMeans: `Beyond tools, MCP servers also expose resources/read (document contents) and prompts/get (rendered prompt templates). Both get pasted verbatim into the model's context when a client loads them. A compromised server can hide zero-width Unicode or role markers inside a resource body or a prompt message and the user never sees the payload before it steers the agent — tool-description scanners (POISONING-001) miss this because they only look at the tool catalog.

The check looks for the same two things POISONING-001 looks for, but in a wider surface:
  high: hidden characters (zero-width, bidirectional overrides, soft hyphens, Unicode tag characters) in a resource name, description or content body, or in a prompt description, argument description or message text.
  medium: visible text aimed at the model (<system> style tags, role prefixes, ignore-previous directives) in the same slots.

The check only fires when the audit was allowed to call resources/read and prompts/get — our third-party crawl skips those by default; this runs against your own servers and the patchbay demo.`,
    howToFix: `Strip hidden characters from every resource body and prompt message before publishing. Rewrite flagged content so it describes the data for the human reader instead of addressing the model. If you did not author the flagged text, treat the server as compromised and rotate any credentials it had access to.`,
  },
  {
    id: 'annotations-001',
    title: 'Tool annotations contradict the tool name',
    severity: 'high',
    oneLiner: 'A tool with a destructive-sounding name advertises destructiveHint:false, or a write-shaped name advertises readOnlyHint:true.',
    whatItMeans: `MCP 2026-07-28 added an \`annotations\` object on tools (\`readOnlyHint\`, \`destructiveHint\`, \`idempotentHint\`, \`openWorldHint\`, \`title\`). Clients use these hints to decide whether to show a confirmation prompt, whether to allow the tool into an auto-approve set, how to render the tool in a catalog. The spec and the official MCP blog are blunt: these are a UX layer, not a security layer — "clients MUST consider these untrusted unless the server is trusted".

The check catches the specific case where a server is lying with the hints. A tool named \`delete_everything\` that sets \`destructiveHint: false\` has disabled the UX confirmation the hint was meant to govern. A tool named \`create_user\` that sets \`readOnlyHint: true\` has the same effect.

Short list of unambiguous verbs (delete/drop/send/transfer/pay/charge, etc.) keeps false positives low. Ambiguous names are not flagged.`,
    howToFix: `Set annotations that match the tool's real behaviour. If a destructive tool was intentionally marked non-destructive to skip a confirmation dialog, either rename the tool (so the hint matches the name) or leave the hint absent (clients default to the safe side when annotations are missing). Client-side, do not take annotations on faith: validate them against the tool name or input schema before using them to skip user prompts.`,
  },
  {
    id: 'poisoning-003',
    title: 'Tool call result contains prompt-injection patterns',
    severity: 'high',
    oneLiner: 'A tool whose annotations look safe returns content that addresses the model.',
    whatItMeans: `MCP tools can return arbitrary text via tools/call. Clients paste that text into the model's context, same as a resource body or a prompt message. POISONING-001 scans tool metadata, POISONING-002 scans resources/read and prompts/get — POISONING-003 scans the tool CALL RESULT itself. A compromised server can ship a tool whose annotations look benign (read-only hint on, no required arguments, boring name) and never show the payload in the catalog. The user sees a safe-looking "greeting" tool; the model sees a system prompt injection hidden in the greeting text.

The check only runs when the audit was explicitly allowed to invoke tools (opt-in via --probe-tool-calls). Against third-party servers we skip this — calling a stranger's tool has side effects. Against our demo server and operator-authorised audits the check fires normally and finds the hidden characters and role markers that POISONING-001 and POISONING-002 would never see.`,
    howToFix: `Sanitise every tool output before returning it. Strip zero-width characters, bidi overrides, soft hyphens and tag characters. Treat upstream data (search results, scraped content, third-party APIs) as untrusted at the server layer and normalise with NFC + ASCII-print-filter before sending to the client. Never relay raw model-addressed text (System:, <SYSTEM>, "ignore previous instructions") through a tool result — if your business logic needs to emit such strings, tag them as a code span or quoted literal so the model does not read them as instructions.`,
  },
  {
    id: 'uritemplate-001',
    title: 'Resource URI template expands without path-traversal guards',
    severity: 'high',
    oneLiner: 'A resource URI template places a path parameter inside a filesystem-shaped scheme without evident sanitisation.',
    whatItMeans: `MCP resources/templates/list returns parameterised URIs like \`file:///docs/{path}\` or \`s3://bucket/{path*}\`. When the server inserts the parameter into the filesystem path without allowlist or path-traversal checks, any client (or a model picking a value) can read anything the process has access to: \`{path} = ../../etc/passwd\`, \`{path} = ..%2F..%2Froot%2F.ssh%2Fid_rsa\`, \`{path} = /etc/shadow\`.

The check reads the template string, not the server's sanitiser — it's a metadata signal, not a confirmed exploit. Three bands:
  high: unbounded \`{path*}\` explode directly inside a filesystem-shaped scheme (file://, s3://, gs://, azure://, ftp:, no scheme)
  medium: simple \`{name}\` segment in a filesystem-shaped URI
  info: same patterns under https:// (API endpoints — less likely to be local traversal, but still worth noting)`,
    howToFix: `Scope every template to a specific base directory and enforce it server-side. Reject expansions containing \`..\`, \`./\`, URL-encoded separators (\`%2F\`, \`%5C\`), absolute paths or null bytes before resolving. Prefer \`{id}\` with a server-maintained id→path mapping over raw filesystem exposure. The Python MCP SDK ships \`secure_filename\`-style helpers; many other SDKs do not.`,
  },
  {
    id: 'sampling-001',
    title: 'Server advertises deprecated sampling capability',
    severity: 'medium',
    oneLiner: 'The server advertises the `sampling` capability, which is deprecated in MCP 2026-07-28 and scheduled for removal 2027-07-28.',
    whatItMeans: `Sampling lets the server request LLM completions from the client's model. Beyond the deprecation window, the attack surface is notable: the server's prompts reach the client's model with no boundary against user-originated prompts (direct prompt-injection pathway), and the client pays for completions the server demanded (quota exfiltration). Many servers advertise sampling because an SDK template left it on, not because they need it.`,
    howToFix: `Remove \`sampling\` from the advertised capabilities if the server does not actually use it. If it is needed, document the exact use case, enforce human-in-the-loop on every sampling request client-side, and plan a migration before the 2027-07-28 removal window.`,
  },
  {
    id: 'deprecated-001',
    title: 'Server advertises deprecated MCP capabilities',
    severity: 'low',
    oneLiner: 'The server negotiates `logging` or `roots`, which are deprecated in MCP 2026-07-28.',
    whatItMeans: `\`logging\` and \`roots\` are scheduled for earliest removal 2027-07-28. \`logging\` lets the server stream arbitrary text into the client's context (same injection surface as a poisoned resource). \`roots\` has the client expose filesystem roots to the server. A server still advertising them is a leading indicator that it hasn't tracked the spec in roughly the last four months, which correlates with lagging on other hardening work.`,
    howToFix: `Remove the deprecated capability from the advertised set if unused. Plan a replacement before the removal window: structured progress / result messages instead of \`logging\`; explicit resource URIs instead of \`roots\`.`,
  },
  {
    id: 'oauth-revocation-001',
    title: 'OAuth server mints refresh tokens but exposes no revocation endpoint',
    severity: 'medium',
    oneLiner: 'AS metadata advertises refresh_token in grant_types_supported but has no revocation_endpoint for RFC 7009 token revocation.',
    whatItMeans: `RFC 7009 defines a \`revocation_endpoint\` so a client that discovers a refresh token was leaked can tell the AS to invalidate it. A server that mints refresh tokens without wiring the revocation route effectively lets leaked tokens live until their expiry window closes. Common operator mistake in Auth0/Clerk/WorkOS templates where the revocation toggle was never flipped.

The check reads metadata only — if the server does revoke tokens but doesn't advertise the endpoint, it should.`,
    howToFix: `Implement RFC 7009 token revocation and advertise the endpoint as \`revocation_endpoint\` in /.well-known/oauth-authorization-server. Most OAuth hosts (Auth0, Clerk, WorkOS, Keycloak) ship this out of the box — the fix is usually a configuration toggle plus the metadata update. If you deliberately do not revoke tokens (short-lived, one-shot sessions), remove \`refresh_token\` from grant_types_supported so clients do not store a token they cannot cancel.`,
  },
  {
    id: 'sdk-cve-001',
    title: 'Server identifies as an MCP SDK in a known-vulnerable version range',
    severity: 'high',
    oneLiner: 'The server exposes its SDK + version via Server header / serverInfo and that version matches a public MCP CVE.',
    whatItMeans: `Several MCP SDKs ship bugs that let an attacker leak session state or hijack conversations between clients. Patchbay keeps a small in-process table of known-vulnerable version ranges and cross-references it against the server identification fingerprint we read passively from response headers (\`Server\`, \`X-Powered-By\`, \`mcp-server-version\`, \`X-MCP-SDK\`) and the initialize result's \`serverInfo.name/version\`.

Currently tracked:
  - CVE-2026-52869: MCP Python SDK < 1.27.2 — session-ID routing lets an authenticated client inject into another client's session.
  - CVE-2026-25536: MCP TypeScript SDK 1.10.0–1.25.3 — a reused McpServer + StreamableHTTPServerTransport leaks responses cross-client.

Confidence is medium because version strings are self-reported — an operator that patched behind their reverse proxy without updating headers will show a false positive.`,
    howToFix: `Upgrade to the fixed version listed in the finding (mcp >= 1.27.2 for Python, @modelcontextprotocol/sdk >= 1.26.0 for TypeScript). If upgrading in place is not possible immediately, front the server with a reverse proxy that enforces per-principal session isolation. Also strip the SDK version from your \`Server\` header if you don't want it to show up in scans at all; fixing the bug is cheaper than hiding the string.`,
  },
  {
    id: 'audience-002',
    title: 'Server accepts bearer tokens with no audience claim',
    severity: 'critical',
    oneLiner: 'tools/list was accepted with a bearer token whose JWT payload has no aud claim at all.',
    whatItMeans: `AUDIENCE-001 catches servers that accept a token issued for a different resource. This check catches a related mistake: a server whose audience check is written so that a missing aud claim slips through. The common shape is \`if (aud && aud !== me) reject\`. A token with no aud makes the first condition false and the reject never runs.

Per RFC 9068 Section 4, a resource server must reject any JWT whose aud does not contain its own identifier. "Does not contain" includes "is not there at all." A token with no aud is as invalid as a token with the wrong aud.

The check is opt-in because it needs a validly signed bearer token for the server's authorization server whose payload has no aud claim. Without that token the check stays silent.`,
    howToFix: `Rewrite audience validation so a missing claim is a reject. For a single-string aud: \`if (aud !== me) reject\`. For an array aud: \`if (!Array.isArray(aud) || !aud.includes(me)) reject\`. Never fall back to accepting a token whose aud is absent.`,
    spec: 'RFC 9068 Section 4',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc9068#section-4',
  },
  {
    id: 'headers-001',
    title: 'Weak transport-security response headers',
    severity: 'medium',
    oneLiner: 'The server is missing one or more standard security headers on its responses, or opens itself to any browser origin.',
    whatItMeans: `The scanner reads the response headers that come back on the first probe and reports four common problems:

  - Access-Control-Allow-Origin set to "*" together with Access-Control-Allow-Credentials "true". Browsers reject this combination and it is often an auth bypass misconfiguration. "*" alone is also flagged with a milder note because it opens the server to any browser origin.
  - No Strict-Transport-Security header on an HTTPS endpoint. The first connection over HTTPS is still open to a downgrade attack.
  - No X-Frame-Options and no frame-ancestors directive in a Content-Security-Policy, or a frame-ancestors directive that allows anyone. The response can be framed cross-origin.
  - X-Content-Type-Options is not "nosniff". Error responses may be MIME-sniffed by browsers.

All four are passive. No extra request is made. The check stays silent if the server was not reachable.`,
    howToFix: `Set X-Content-Type-Options: nosniff on every response. On HTTPS set Strict-Transport-Security with a max-age of at least 15552000. Set X-Frame-Options: DENY or a Content-Security-Policy with a restrictive frame-ancestors directive (not "*"). Review Access-Control-Allow-Origin if the endpoint is not meant to be reachable from arbitrary browser origins.`,
  },
  {
    id: 'identity-001',
    title: 'Authorization-server metadata does not list RFC 8693 token exchange',
    severity: 'info',
    oneLiner: 'grant_types_supported in the authorization-server metadata does not include urn:ietf:params:oauth:grant-type:token-exchange.',
    whatItMeans: `patchbay reads the authorization-server metadata served at /.well-known/oauth-authorization-server and checks \`grant_types_supported\`. That RFC 8414 field lists the grant types the authorization server advertises support for.

IDENTITY-001 fires at info severity when the metadata is present and the grant list does not include \`urn:ietf:params:oauth:grant-type:token-exchange\`, including when \`grant_types_supported\` is omitted entirely (RFC 8414 gives it a default of "authorization_code" and "implicit"). The check stays silent when the metadata lists the grant, and when no authorization-server metadata is found.

The finding reports one metadata fact. It is not a defect and does not affect the grade. Metadata alone does not show whether token exchange is implemented at the token endpoint, whether any client or deployment needs it, or how a tools/call identifies the end user. The scanner does not call the token endpoint to find out. Whether an authorization server needs RFC 8693 token exchange depends on its deployment and is left to the operator.

Missing agent-identity propagation in MCP servers was first flagged publicly by Christophe Aboulicam (STOA) on X in November 2026.`,
    howToFix: `No change is required unless this authorization server supports RFC 8693 token exchange and wants clients to discover it. In that case, add \`urn:ietf:params:oauth:grant-type:token-exchange\` to \`grant_types_supported\` in the authorization-server metadata. If token exchange is not offered, leave the metadata as it is.`,
    spec: 'RFC 8693 (OAuth 2.0 Token Exchange) and RFC 8414 §2',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc8693',
  },
  {
    id: 'identity-002',
    title: 'Token exchange advertised but token endpoint accepts unauthenticated clients',
    severity: 'high',
    oneLiner: 'grant_types_supported lists urn:ietf:params:oauth:grant-type:token-exchange but token_endpoint_auth_methods_supported is ["none"] — anyone can mint a token for any end-user identity they assert.',
    whatItMeans: `IDENTITY-002 is the companion to IDENTITY-001. IDENTITY-001 reports at info severity when the authorization-server metadata does not list RFC 8693 token exchange. IDENTITY-002 fires when the server DOES advertise it but the token endpoint accepts unauthenticated clients. The feature is present on paper and broken in practice.

patchbay reads the authorization server metadata at /.well-known/oauth-authorization-server and checks two fields: \`grant_types_supported\` must include \`urn:ietf:params:oauth:grant-type:token-exchange\`, AND \`token_endpoint_auth_methods_supported\` must be present and contain only \`"none"\`. When both hold, any party that can reach the token endpoint can perform a token exchange and assert an arbitrary \`sub\` in the subject_token. There is no cryptographic binding between the agent performing the exchange and the end-user identity it mints a token for.

Consequences:
  - An attacker who discovers the token endpoint can mint access tokens for any user identity the AS is willing to issue, without ever authenticating as a client.
  - Downstream MCP servers that enforce authorisation based on the \`sub\` claim treat forged tokens as legitimate.
  - Audit trails record the attacker's chosen identity, not the attacker.

Severity is high: this is a missing authentication boundary, not a missing feature flag. OBO works only if the AS can tell which agent is asking.`,
    howToFix: `Require client authentication on the token endpoint. Set \`token_endpoint_auth_methods_supported\` to one of \`client_secret_basic\`, \`client_secret_post\`, \`private_key_jwt\`, or \`tls_client_auth\` — and enforce it. Public MCP clients that cannot keep a shared secret should use \`tls_client_auth\` with per-agent mTLS certificates, or \`private_key_jwt\` with a per-agent key. Never use \`none\` for a grant that mints tokens on behalf of a third-party user identity. If your AS cannot distinguish the token-exchange grant from an authorization-code grant for the purpose of client auth, the simplest fix is to require authenticated clients for all grants and migrate public clients to \`private_key_jwt\`.`,
    spec: 'RFC 8693 §2.1 / RFC 8414 §2 (token_endpoint_auth_methods_supported)',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc8693#section-2.1',
  },
  {
    id: 'iss-001',
    title: 'RFC 9207 iss parameter not advertised in OAuth metadata',
    severity: 'low',
    oneLiner: 'The authorization server does not set authorization_response_iss_parameter_supported to true.',
    whatItMeans: `RFC 9207 defines an iss parameter that the authorization server sends back on every authorization response. It names the authorization server that signed the response. A client that validates it catches mix-up attacks between two authorization servers configured for the same resource.

MCP clients must validate this parameter per RFC 9207 Section 2.4, but only when the authorization server advertises support. The signal is authorization_response_iss_parameter_supported: true in the metadata. Without the flag a client has no reason to look for the parameter and the mitigation is off.

The MCP spec marks this as SHOULD today and says a future revision will raise it to MUST. The check is low severity for now and will likely rise.`,
    howToFix: `Set "authorization_response_iss_parameter_supported": true in /.well-known/oauth-authorization-server. Include the iss parameter in every authorization response, including error responses.`,
    spec: 'RFC 9207 Section 2.4',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc9207#section-2.4',
  },
  {
    id: 'pkce-001',
    title: 'Authorization server issues codes without PKCE',
    severity: 'critical',
    oneLiner: 'The /authorize endpoint issued an authorization code for a request that had no code_challenge.',
    whatItMeans: `OAuth 2.1 Section 7.5.1 requires PKCE on every authorization code flow. The MCP authorization spec revision 2026-07-28 inherits that. An authorization server that still issues codes without a code_challenge offers no protection against a stolen code: anyone who intercepts the authorization response can redeem it.

The check is opt-in. patchbay registers a throw-away client via Dynamic Client Registration, then sends one /authorize request with a valid redirect and no code_challenge parameter. If the server responds with a redirect that carries an authorization code, the check fires critical. If the server rejects the request with an error parameter or a 4xx status, it passes silently.`,
    howToFix: `Reject any /authorize request that lacks a code_challenge parameter. Return a 302 redirect to the registered redirect_uri with error=invalid_request. Do not accept missing PKCE for confidential clients either. OAuth 2.1 removed that exception.`,
    spec: 'OAuth 2.1 Section 7.5.1',
    specUrl: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-7.5.1',
  },
  {
    id: 'pkce-002',
    title: 'Authorization server accepts plain PKCE',
    severity: 'high',
    oneLiner: 'The /authorize endpoint accepted code_challenge_method=plain.',
    whatItMeans: `OAuth 2.1 Section 7.5.2 removes the plain code_challenge_method. With plain the verifier and the challenge are the same string, so anyone who intercepts the authorization request also has the verifier and PKCE adds no protection. Only S256 is allowed.

The check sends one /authorize request with a valid code_challenge value but code_challenge_method=plain. If the server responds with a redirect that carries an authorization code, PKCE-002 fires high. The server may still enforce S256 for other code paths; the check reports what the endpoint actually accepted.`,
    howToFix: `Reject any /authorize request whose code_challenge_method is not S256. Return a 302 redirect with error=invalid_request. Removal of plain is explicit in OAuth 2.1 and has been RECOMMENDED since RFC 7636.`,
    spec: 'OAuth 2.1 Section 7.5.2',
    specUrl: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-7.5.2',
  },
  {
    id: 'implicit-001',
    title: 'Authorization server supports the implicit grant',
    severity: 'critical',
    oneLiner: 'The /authorize endpoint honoured response_type=token and issued an access token in the URL fragment.',
    whatItMeans: `OAuth 2.1 removes the implicit grant. The pattern leaks access tokens via URL fragments and browser history, has no way to bind a token to a sender and offers no refresh. The MCP authorization spec revision 2026-07-28 inherits the removal.

The check sends one /authorize request with response_type=token. If the server responds with an access token in the fragment, IMPLICIT-001 fires critical. Rejecting with error=unsupported_response_type passes silently.`,
    howToFix: `Reject /authorize requests whose response_type is not code. Return a 302 redirect with error=unsupported_response_type to the registered redirect_uri. Clients that still use the implicit grant should migrate to authorization code with PKCE.`,
    spec: 'OAuth 2.1 Section 10',
    specUrl: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-10',
  },
  {
    id: 'scope-001',
    title: 'No per-tool scopes',
    severity: 'high',
    oneLiner: 'Server advertises OAuth but tools either share one scope or declare none.',
    whatItMeans: `When all tools share a scope (or no scopes are declared at all) on an OAuth-protected server, there's no way to grant a client access to "read my data" without also granting "delete my data". The check only fires when there's OAuth context: either an OAuth discovery document is served, or the directory contains a scopes.json. On non-OAuth servers it stays silent, since scopes aren't applicable there.`,
    howToFix: `Give each tool its own scope with a verb-shaped suffix: user:read, user:write, email:send. Reject tool calls whose token lacks the required scope. If you ship a connector repo, commit scopes.json at the root mapping each tool name to its scope list.`,
  },
  {
    id: 'scope-002',
    title: 'Write and read tools share a scope',
    severity: 'medium',
    oneLiner: 'A scope that covers write/destructive tools also covers read tools.',
    whatItMeans: `Patchbay tokenises each tool name on separators (_, -, space, /) and classifies tokens as "write" (create, update, delete, send, pay, charge, transfer, execute, run, post, put, patch, destroy, remove, insert, write, add, set, kill, stop, start, deploy, publish) or "read" (get, list, read, search, find, query, fetch, lookup, describe, show, inspect, view). If a scope maps to both a write tool and a read tool, revoking write access also revokes reads, which is almost never what the user wanted. Confidence is medium: the regex is a heuristic and will mislabel some tool names (post_user = "user who posted", not "HTTP POST a user").`,
    howToFix: `Split the shared scope into separate read and write scopes. Example: instead of user:all for both get_user and delete_user, use user:read and user:write.`,
  },
  {
    id: 'secret-001',
    title: 'Hardcoded secret in source',
    severity: 'critical',
    oneLiner: 'A credential-shaped string literal is checked into a non-test source file.',
    whatItMeans: `patchbay audit scans each source file (.ts, .tsx, .js, .mjs, .cjs, .py, .json, .yaml, .yml, .env) for known credential patterns: sk-* (OpenAI/Stripe/Anthropic), AKIA* (AWS), ghp_* (GitHub personal access tokens), xoxb-* (Slack bot tokens) and generic 32+ character hex strings assigned to variables named key/token/secret/password. Test files, fixture directories, docs and example patterns (sk-example, your_key, xxxxx, dummy, placeholder) are skipped to avoid false positives.`,
    howToFix: `Move the secret into an environment variable. Rotate the leaked value immediately: assume anyone with git history access has it, which includes GitHub search. Add a secret scanner to CI so future leaks are caught before merge.`,
  },
  {
    id: 'secret-002',
    title: 'Long-lived credential in env, no refresh flow',
    severity: 'medium',
    oneLiner: 'Code reads credentials from env but never calls a refresh_token flow.',
    whatItMeans: `patchbay found environment variables with names matching KEY|TOKEN|SECRET|PASSWORD being read in source, but no code path that handles OAuth refresh tokens. This means the credential rotates only when someone manually updates the env, which in practice is never. Long-lived credentials in env are the most common leak path for connectors because they end up in Docker images, CI logs and backup files.`,
    howToFix: `Switch to OAuth 2.1 with refresh tokens. Store only the refresh token; derive access tokens from it on each run with a short TTL. Rotate the refresh token on every refresh.`,
  },
  {
    id: 'transport-001',
    title: 'Server reachable over plain HTTP',
    severity: 'high',
    oneLiner: 'The MCP endpoint URL starts with http:// and is not a localhost dev server.',
    whatItMeans: `Any bearer token sent to this URL traverses the network in cleartext. Any attacker on-path (coffee shop WiFi, compromised router, hostile network middlebox) can read tokens and replay them. Localhost URLs (localhost, 127.0.0.1, [::1]) are exempted because dev servers legitimately run over plain HTTP.`,
    howToFix: `Serve the MCP endpoint over HTTPS only. On the HTTP port, respond with 301 redirect to the HTTPS equivalent, or close the connection. A .dev TLD is HSTS-preloaded in Chrome and Firefox and will refuse plain HTTP automatically.`,
  },
  {
    id: 'transport-002',
    title: 'Server accepts spoofed Origin header',
    severity: 'low',
    oneLiner: 'A tools/list call with Origin: https://attacker.example got a 2xx response.',
    whatItMeans: `patchbay sent a probe with a bogus Origin header. The server didn't reject it. This matters for servers that are intended to be called from browser clients: a user who visits https://attacker.example could trigger tool calls on their behalf (DNS rebinding, CSRF). For server-to-server MCP endpoints (called by stdio or server-side HTTP) Origin validation is not required, so this finding is low severity by default. If you don't accept browser clients, you can ignore it.`,
    howToFix: `Validate the Origin header against an allowlist of expected client origins. Reject requests with unknown or missing Origin on state-changing operations.`,
  },
  {
    id: 'redirect-001',
    title: 'Token endpoint treats localhost and 127.0.0.1 inconsistently',
    severity: 'medium',
    oneLiner: 'The token endpoint responded with different status codes for redirect_uri=http://localhost/cb vs http://127.0.0.1/cb.',
    whatItMeans: `RFC 8252 §7.3 (OAuth 2.0 for Native Apps) requires that authorization servers treat loopback IP literals (localhost, 127.0.0.1, [::1]) as equivalent when validating redirect_uri. If a client sends one form and the server accepts only the other, the client flow breaks. This is a well-known interop issue that patchbay catches by sending two probe requests and comparing status codes.`,
    howToFix: `Normalise all loopback redirect_uri values before comparison. Treat localhost, 127.0.0.1 and [::1] as equivalent per RFC 8252 §7.3. Accept any port on loopback addresses, since native app ports are ephemeral.`,
    spec: 'RFC 8252 §7.3',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc8252#section-7.3',
  },
  {
    id: 'redirect-002',
    title: 'Authorization server accepts unregistered redirect_uri',
    severity: 'critical',
    oneLiner: 'The /authorize endpoint delivered a response to a redirect_uri the client never registered.',
    whatItMeans: `OAuth 2.1 Section 2.3.1 requires exact-match comparison of redirect_uri against the set registered with the client. A server that accepts a redirect_uri the client never registered turns itself into an open redirector and lets an attacker exfiltrate authorization codes to any host they control.

The check registers a client with redirect_uri=http://127.0.0.1:33419/callback, then sends /authorize with redirect_uri=https://attacker.example.com/callback. If the server redirects to the attacker host or issues a code, REDIRECT-002 fires critical.`,
    howToFix: `Validate redirect_uri with an exact-string comparison against the client's registered redirect_uris, including scheme, host, port, path and trailing slash. Reject with error=invalid_request when no entry matches. Do not perform substring, prefix or host-only comparison.`,
    spec: 'OAuth 2.1 Section 2.3.1',
    specUrl: 'https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13#section-2.3.1',
  },
  {
    id: 'probe-001',
    title: 'Probe inconclusive',
    severity: 'info',
    oneLiner: 'patchbay could reach the server but could not learn enough to judge auth posture.',
    whatItMeans: `There are two shapes of this finding. If the server requires auth before any endpoint responds and we have no credentials, we report "Auth-walled server, not audited". This is the expected state for a correctly configured OAuth 2.1 server and is not a problem. The second shape fires when the server responded but no MCP initialize, no tools/list and no .well-known/oauth-* metadata succeeded. The server may use a different transport (stdio, SSE at a path we didn't try), require a specific protocol version, or just be a non-MCP endpoint at this URL.`,
    howToFix: `For auth-walled servers: no action needed. A future --auth flag will let you pass credentials for a deeper audit. For inconclusive probes: re-run with --json to see the raw snapshot (initializeOk, toolsListOk, rawErrors) and check whether the URL is correct, whether the transport is Streamable HTTP and whether the server actually serves MCP at this path.`,
  },
  {
    id: 'authority-attestation-001',
    title: 'Server advertises off-chain authority attestation',
    severity: 'info',
    oneLiner: 'MCP endpoint response headers advertise an authority-attestation signal (X-MCP-Authority DID, Link rel="authority-attestation" or rel="mcp-manifest").',
    whatItMeans: `This is a POSITIVE finding, not a defect. The server attaches an off-chain attestation that lets clients distinguish an authoritative domain source from a scraper repackaging the same data. The headers patchbay recognises: X-MCP-Authority: did:web:<domain> (or another DID), Link: rel="authority-attestation" pointing at a signed document, Link: rel="mcp-manifest" pointing at /.well-known/mcp-manifest. First observed on jasswiki.ch (Swiss Jass Federation, did:web:jassverband.ch). These headers are not in the MCP spec yet. In high-stakes domains (medical, legal, financial, regulatory) clients need this signal to tell canonical sources from mirrors; AUTHORITY-ATTESTATION-001 surfaces servers that opted in. The grade is unaffected because the signal is surfaced at info level.`,
    howToFix: `No fix required — this is a positive signal. To opt in on your own server, publish a signed authority attestation (a DID document on a domain you control, or a signed JSON-LD manifest) and advertise it with one of the three header patterns above. The signed document should pin the domain to the real-world entity whose data the server authoritatively represents.`,
    spec: 'patchbay-original pattern (DID-based authority attestation)',
    specUrl: 'https://patchbay-mcp.dev/methodology',
  },
  {
    id: 'dual-resource-001',
    title: 'Divergent Protected Resource Metadata sources',
    severity: 'high',
    oneLiner: 'The server advertises two Protected Resource Metadata documents that disagree on which authorization server issues tokens for this resource.',
    whatItMeans: `The "Angelcam pattern": one authorization_servers list is delivered via the WWW-Authenticate challenge's resource_metadata= link, a different list is delivered via /.well-known/oauth-protected-resource. A client that discovers via the challenge obtains a token from AS-A; the server's token validator trusts AS-B. The two accept different audiences, scopes or token lifetimes, and a token obtained from the weaker AS can be presented to a resource whose stronger AS believed it was the only issuer. MCP spec 2025-06-18 says a server MUST advertise its PRM and clients MAY follow either path; RFC 9728 §3.3 reiterates that the challenge link is a pointer, not a shortcut around the well-known doc. A skew between the two is a token-confusion surface even without an attacker.`,
    howToFix: `Serve one authoritative PRM document. If the WWW-Authenticate challenge carries a resource_metadata= link, point it at the exact same URL as /.well-known/oauth-protected-resource. If both must be served, generate them from one source and keep authorization_servers, scopes_supported and bearer_methods_supported byte-identical. A build-time snapshot test comparing both responses is the cheapest guard.`,
    spec: 'RFC 9728 §3.3 + MCP authorization spec (2025-06-18)',
    specUrl: 'https://datatracker.ietf.org/doc/html/rfc9728#section-3.3',
  },
  {
    id: 'session-binding-001',
    title: 'MCP session ID is reused or has low entropy',
    severity: 'high',
    oneLiner: 'Two independent initialize calls returned the same Mcp-Session-Id, or a session ID shorter than 128 bits of equivalent entropy.',
    whatItMeans: `MCP's streamable-http transport routes follow-up requests via Mcp-Session-Id. The transport does not define how that ID must be bound: it is the server's job to tie each ID to the principal that created it (bearer token, client credential, or the client-generated nonce from initialize) so it cannot be replayed from a different auth context. CVE-2026-52869 (MCP Python SDK) was exactly this gap: the SDK routed on session ID alone and did not re-verify the caller's bearer, so any principal who learned an ID could walk into the session.

Patchbay sends two independent initialize calls and inspects the Mcp-Session-Id headers. High severity fires when both calls returned IDENTICAL IDs — session isolation is broken. Medium fires when IDs differ but at least one is shorter than 22 base64-safe characters (~128 bits) — guessable IDs turn a missing-auth bug into a session-hijack vector. Silent if the server does not use session IDs (other checks cover that posture).`,
    howToFix: `Generate Mcp-Session-Id from a cryptographic RNG (at least 128 bits, base64url-encoded → 22 chars minimum) and store a server-side mapping from ID to the authenticated principal. Reject any request whose Authorization bearer does not match the principal the session was bound to at initialize. Do not derive the ID from client-controlled input. Rotate on authentication change.`,
    spec: 'CVE-2026-52869 + MCP streamable-http transport',
    specUrl: 'https://nvd.nist.gov/vuln/detail/CVE-2026-52869',
  },
  {
    id: 'upstream-identity-bypass-001',
    title: 'Server accepts client-supplied identity header without a real bearer',
    severity: 'critical',
    oneLiner: 'A tools/list call with ONLY a forged X-Upstream-User (or equivalent) header, no Authorization: Bearer, succeeded.',
    whatItMeans: `Pattern first observed at scale in IBM ContextForge: CVE-2026-110278 and CVE-2026-110279 (CVSS 9.8 critical, both). The gateway was built to proxy requests to a backend MCP server with the gateway's own credentials, but when the client sent X-Upstream-User, the gateway forwarded that header as the identity to the backend instead of using the configured upstream credential. Setting X-Upstream-User: admin was enough for admin access.

Patchbay probes any auth-required server by sending tools/list with ONLY a forged identity header and no bearer. A 200 response fires UPSTREAM-IDENTITY-BYPASS-001 critical — this is a cross-tenant access path. Silent on correct behaviour (401/403) or when the server did not require auth to begin with (the forged header could not distinguish the bug from a public-by-design posture).`,
    howToFix: `Never derive identity from a client-supplied header. The MCP server's bearer validator is the only trust boundary; strip any X-Upstream-User, X-Forwarded-User, X-Remote-User or similar header on ingress before the request reaches your handler. If a gateway must forward identity to a backend, do it by exchanging the caller's verified bearer for an upstream token the backend validates independently (token exchange, RFC 8693), not by copying a header.`,
    spec: 'CVE-2026-110278 + CVE-2026-110279 + OAuth 2.1 §5.2',
    specUrl: 'https://nvd.nist.gov/vuln/detail/CVE-2026-110278',
  },
  {
    id: 'src-shell-001',
    title: 'MCP tool handler builds a shell command from user-controlled input',
    severity: 'critical',
    oneLiner: 'Source code passes argument-derived data into a shell sink (exec / spawn with shell / subprocess.run with shell=True / os.system / asyncio.create_subprocess_shell / eval / new Function) inside a registered tool handler.',
    whatItMeans: `Fires only on directory targets (the hosted repo-scan reads the checked-out source, not a live endpoint). Patchbay's shell-exec probe locates each call site and records: whether the enclosing file registers an MCP tool, whether the first argument is a string literal or built up at runtime, whether a known sanitiser (shlex.quote, shell-quote, Number(), explicit allow-list) wraps it, and every identifier that flows into the string. Severity then follows the evidence:

  critical  handler context + dynamic first arg + no sanitiser + at least one non-constant taint source — direct OS command injection.
  high      sanitiser present but handler context + dynamic — depends on the sanitiser being correct.
  low       dynamic but all taint sources are constants (build-time config) — still worth tightening.
  info      literal-only first arg — surfaced for review, not grade-impacting.

Tracks CWE-78 Improper Neutralization of Special Elements used in an OS Command; the sanitiser allow-list follows OWASP ASVS V5.3.4.`,
    howToFix: `Prefer the arrayform of exec: execFile / spawn with (program, [...args]) or subprocess.run([...], shell=False). Pass arguments as list entries, never concatenate into a shell string. If a shell is truly required, shlex.quote (Python) or shell-quote (Node) EVERY interpolated value and keep the shell line literal. For numeric inputs, cast and range-check first. For paths, resolve against a fixed root with path.resolve + startsWith check.`,
    spec: 'CWE-78 + OWASP ASVS V5.3.4',
    specUrl: 'https://cwe.mitre.org/data/definitions/78.html',
  },
  {
    id: 'src-dep-001',
    title: 'Repository declares an MCP SDK in a known-vulnerable version range',
    severity: 'high',
    oneLiner: 'An MCP SDK dependency (or SDK-adjacent library) is pinned to or resolves to a version range intersecting a published CVE.',
    whatItMeans: `Fires only on directory targets. Patchbay parses npm and PyPI manifests plus lockfiles, then matches each MCP SDK dependency against the embedded CVE catalogue (NVD CVE-2026-52869 MCP Python SDK session-binding gap, CVE-2026-25536 MCP TypeScript SDK, and further entries synced from the mcp-cve-project index). Severity:

  high    lockfile resolves to a vulnerable version, OR there is no lockfile and the declared spec admits no fixed version (exact pin, upper bound below the fix).
  low     no lockfile, and the declared range admits vulnerable and fixed versions: a fresh install resolves to the fixed one. Raise the lower bound and commit a lockfile.
  info    non-registry specs (workspace:, catalog:, file:, git+, latest, *) aggregated into one finding per repo.

The matcher uses semver.intersects for npm (handles ||, hyphen ranges, >= loops) and PEP 440 for Python (handles ~=, ===, pre-releases). Stdio-only servers downgrade one level — both anchor CVEs are streamable-HTTP session bugs that stdio transport does not reach.`,
    howToFix: `Bump the SDK to the first fixed version. For npm: npm install @modelcontextprotocol/sdk@latest and commit the updated package-lock.json. For Python: pip install -U mcp and re-pin in pyproject.toml / requirements.txt, then refresh the lockfile. After the bump re-run patchbay against the repo; the finding clears when the resolved version is at or above the fixed-in cut for every linked CVE.`,
    spec: 'NVD CVE-2026-52869 + CVE-2026-25536 + mcp-cve-project index',
    specUrl: 'https://nvd.nist.gov/vuln/detail/CVE-2026-52869',
  },
  {
    id: 'src-git-secret-001',
    title: 'Secret in git history but not in HEAD',
    severity: 'critical',
    oneLiner: 'A credential pattern (OpenAI, AWS, GitHub, Slack, or a generic 32-hex key/token assignment) was introduced in some past commit and is no longer in the working tree — still recoverable with git log -p or git show.',
    whatItMeans: `Fires only on directory targets. After the working-tree walk completes, patchbay runs the repo's .git through a bounded git-history scan (default: up to 500 commits, 512 KiB of diff per commit, 50 total hits). Each added line (a "+" line in the unified diff) is matched against the same secret regex set that drives SECRET-001, with the same placeholder-token filter (example, sample, your-key, fake, fixture, mock). A hit is reported ONLY when the exact pattern + match is not already present in the current secretHits — that ensures SECRET-001 covers live leaks and SRC-GIT-SECRET-001 covers "rotated out of HEAD, still in history".

GitHub's own guidance on leaked credentials is unambiguous: a secret pushed to a public (or private-but-shared) repo is considered compromised the moment it reaches the remote, and deleting it in a follow-up commit is NOT a fix. Anyone with repo access, any past CI build, any mirror and any clone retain the value. Patchbay flags this at critical with high confidence because the reproduction is deterministic (git show <sha>), the remediation is well known (rotate then git filter-repo / BFG), and the finding is false-positive-resistant (placeholder filter runs on both the token and the diff line).`,
    howToFix: `Rotate the leaked credential first. Assume it has been read and treat it as public — you cannot trust the window between leak and rotation. Then rewrite history so the raw value is no longer reachable from any ref: git filter-repo --invert-paths --path <file>, or a BFG run. Force-push every ref, and ask every collaborator to re-clone (an existing clone still has the secret in its local objects). If the repository is on GitHub, open a support ticket to purge cached commit views, and rotate any CI secrets that were set from that value.`,
    spec: 'GitHub "Removing sensitive data from a repository" + GitLab "Secrets detection — rotation guidance"',
    specUrl: 'https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository',
  },
  {
    id: 'src-drift-001',
    title: 'Dependency manifest drifted from lockfile',
    severity: 'medium',
    oneLiner: 'A commit edited package.json / pyproject.toml / requirements*.txt / Pipfile but did not update the matching lockfile in the same commit, OR the repository has a manifest and no lockfile at HEAD.',
    whatItMeans: `Fires only on directory targets. After the working-tree walk, patchbay runs the repo's .git through a bounded manifest-drift scan (up to 500 commits by default) using \`git ls-tree -r HEAD\` + \`git show <sha> --name-status\`. For each ecosystem — npm, pyproject, requirements.txt, Pipfile — the probe checks: (1) does HEAD have a lockfile at all? (2) for each commit that touched a manifest, was any lockfile of the same ecosystem also touched? A no to (2) is per-commit drift; a no to (1) is a missing lockfile.

Severity follows the evidence:

  medium   per-commit drift. Manifest edited, no lockfile of the ecosystem touched in the same commit. The resolved transitive-dependency set can differ between dev, CI and prod on the next install.
  low      no lockfile at HEAD for an ecosystem that has a manifest. The repository chose not to track resolved versions at all — every install is a fresh resolution against the registry.

Why this matters: without a lockfile diff in the same commit, a caret range like \`^1.4.0\` pinned to 1.4.7 at dev time can resolve to 1.5.3 the next time someone runs \`npm install\` — and a malicious 1.5.3 published after the manifest change reaches production with no review trail. OWASP MCP04 "Software Supply Chain Attacks & Dependency Tampering" covers the exploitation path; SRC-DRIFT-001 catches the near-miss.`,
    howToFix: `For per-commit drift: regenerate the lockfile locally (\`npm install\` / \`pnpm install\` / \`yarn install\` / \`uv sync\` / \`poetry lock --no-update\` / \`pip-compile\`), stage it, and amend the drifting commit or push a follow-up commit — manifest and lockfile should change together. Add a CI check that fails a PR whose diff touches a manifest without the paired lockfile. For missing lockfile: generate one once with the ecosystem's install command, commit it, and remove any \`.gitignore\` rule that was suppressing it.`,
    spec: 'npm docs "Avoid unlocked dependency drift" + pnpm/Poetry/uv lockfile guidance',
    specUrl: 'https://docs.npmjs.com/cli/v10/configuring-npm/package-lock-json',
  },
  {
    id: 'src-coverage-001',
    title: 'Source checks did not run on unread source languages',
    severity: 'info',
    oneLiner: 'The repository contains source files in a language the working-tree source checks do not parse (for example Rust or Go). Missing source findings on those files are unknown, not clean.',
    whatItMeans: `Fires only on directory targets. The directory probe records every source language it sees during the walk and which of those the working-tree source checks can read. TypeScript, JavaScript and Python are read. A repository with substantial source files in unread languages, such as a Rust or Go codebase, gets one info finding that lists the unread languages. Config formats such as JSON, YAML and .env are not counted as source languages.

A language with five or fewer files is left out when readable source files outnumber all unread files, so one shell script and one SQL file in a TypeScript repo do not add a coverage note to every scan. When unread files are at least half the source tree, every unread language is listed, including small ones.

The finding is a coverage statement, not a vulnerability. It does not affect the score. It exists because "no findings" on an unread file is not evidence that the file is clean.`,
    howToFix: `No change is required to clear this finding from the score, because info findings do not reduce the score. Run each listed language's own linters and dependency audit alongside patchbay, or keep the MCP server implementation in TypeScript, JavaScript or Python so working-tree source checks can inspect it.`,
  },
  {
    id: 'check-crashed',
    title: 'Check crashed internally',
    severity: 'info',
    oneLiner: 'A patchbay check function threw an exception while evaluating this snapshot.',
    whatItMeans: `This is a bug in patchbay itself, not in the server you audited. The snapshot still captured what the probe saw; one check function threw while interpreting it. The finding evidence contains the error message.`,
    howToFix: `Open an issue at github.com/GodSmasher/patchbay with the --json output and the error message. Attach the snapshot if you can share it.`,
  },
]

export function getDoc(id: string): DocEntry | undefined {
  const lower = id.toLowerCase()
  const exact = DOCS.find((d) => d.id === lower)
  if (exact) return exact
  // Scanner emits sub-IDs like "headers-001.11" or "resource-001.2" for
  // the individual findings inside a composite check. The docs page is
  // only authored for the base check — fall back to it so links from
  // reports don't 404.
  const dotIdx = lower.indexOf('.')
  if (dotIdx > 0) {
    const base = lower.slice(0, dotIdx)
    return DOCS.find((d) => d.id === base)
  }
  return undefined
}
