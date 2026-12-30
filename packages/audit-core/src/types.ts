export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export type Confidence = 'high' | 'medium' | 'low'

export type TargetKind = 'remote-url' | 'stdio-command' | 'local-command' | 'directory' | 'patchbay-connector'

export type Transport = 'streamable-http' | 'legacy-sse' | 'unknown'

export interface RemoteProbe {
  /**
   * HTTP statuses the address answered with while the probe looked for an
   * MCP endpoint, in the order first seen. Lets a report say "answered
   * HTTP 503" instead of "did not respond" for a server that is up but
   * not serving.
   */
  httpStatusesSeen?: number[]
  /**
   * Set when tools/list was answered with a JSON-RPC error (on any HTTP
   * status). The list was refused, not empty: `toolsListOk` stays false.
   */
  toolsListError?: string
  /**
   * Set when the tool list is paginated and could not be read to the end.
   * `tools` then holds only the pages that were read.
   */
  toolsListIncomplete?: { pagesRead: number; reason: string }
  url: string
  reachable: boolean
  usesTls: boolean
  transport: Transport
  effectiveEndpoint?: string
  initializeOk: boolean
  toolsListOk: boolean
  authRequired: boolean
  acceptedAuthHeader?: 'bearer' | 'api-key' | 'none'
  /**
   * True when the operator supplied credentials to the scanner (via
   * `authToken` or `authHeader` probe options, or `--auth` / `--auth-header`
   * on the CLI). Reports that render this should surface a "scanned with
   * user-provided auth" badge so readers know the auth-walled checks had
   * reachability on this run. See cold-mail-template-v2 + /methodology.
   */
  userAuthHeaderUsed?: boolean
  tools: Array<ToolDescriptor>
  /**
   * Resources advertised by the server via resources/list, and the
   * contents of the first few fetched via resources/read. Powers
   * POISONING-002 content-level scanning. Only populated when the
   * crawler is in non-metadata-only mode (resources/read returns
   * actual data that we should not pull from third-party servers
   * without authorisation).
   */
  /**
   * Capabilities the server advertised in its initialize result. Powers
   * SAMPLING-001 and DEPRECATED-001 (server still negotiating the
   * sampling / logging / roots capabilities that were deprecated in the
   * 2026-07-28 spec revision).
   */
  advertisedCapabilities?: Record<string, unknown>
  /** Server protocolVersion from initialize result. */
  protocolVersion?: string
  /**
   * Server-identifying strings extracted from response headers (Server,
   * X-Powered-By, mcp-server-version, X-MCP-SDK) plus the initialize
   * response's `serverInfo`. SDK-CVE-001 / SESSION-BINDING-001 use
   * these to cross-reference against known-vulnerable version ranges.
   */
  serverIdentification?: {
    serverHeader?: string
    xPoweredBy?: string
    mcpServerVersion?: string
    xMcpSdk?: string
    serverInfoName?: string
    serverInfoVersion?: string
  }
  resources?: Array<ResourceDescriptor>
  /**
   * Prompts advertised via prompts/list and the materialised argument
   * descriptions + example messages from prompts/get. Second half of
   * the POISONING-002 surface.
   */
  prompts?: Array<PromptDescriptor>
  oauthProtectedResource?: Record<string, unknown>
  oauthAuthServer?: Record<string, unknown>
  originValidation?: 'strict' | 'permissive' | 'unknown'
  redirectLocalhostInconsistent?: boolean
  /**
   * Response headers captured from the first reachable probe response
   * (initialize or the auth-required 401). Keys are lowercased. Used by
   * HEADERS-001 to evaluate CORS, HSTS, X-Frame-Options, Content-Type
   * sniffing posture without making any additional request.
   */
  responseHeaders?: Record<string, string>
  /**
   * The CDN in front of the origin, when one was detected from response
   * headers (`cf-ray`, `x-amz-cf-id`, `x-fastly-request-id`, …). Metadata
   * only; presence of a CDN is not itself a reason to skip any check.
   * See packages/audit-core/src/checks/waf-detect.ts.
   */
  cdnVendor?: 'cloudflare' | 'cloudfront' | 'fastly' | 'vercel' | 'azure-front-door' | 'akamai' | 'sucuri' | 'bunny' | 'netlify'
  /**
   * True when the captured response came from a CDN's WAF challenge page
   * rather than the origin. HEADERS-001 and AUTH-007 use this to suppress
   * findings that would otherwise judge the challenge page instead of the
   * server. Signals: `cf-mitigated: challenge`, `x-sucuri-block`,
   * `x-waf-challenge`, or Cloudflare 403/503 with `cf-ray` but no
   * `cf-cache-status`.
   */
  wafChallenge?: boolean
  /**
   * HTTP status returned when we posted tools/list with a dummy bearer
   * ("patchbay-probe-token"). Populated only when authRequired is true
   * AND the dummy bearer was NOT accepted (rejection path). Used by
   * AUTH-007 to verify the server returns 401 per MCP 2026-07-28.
   */
  invalidTokenStatus?: number
  /**
   * WWW-Authenticate header on the rejection response above. Populated
   * only when invalidTokenStatus is set. AUTH-007 uses it to check that
   * the server advertises how to authenticate.
   */
  invalidTokenWwwAuthenticate?: string
  dcrLoopback?: DcrLoopbackResult
  publicByDesign?: boolean
  publicByDesignEvidence?: string
  aiCatalog?: Record<string, unknown>
  manifestDelta?: ManifestDelta
  audienceProbe?: AudienceProbeResult
  missingAudProbe?: MissingAudProbeResult
  headlessOauth?: HeadlessOauthResult
  sessionBinding?: SessionBindingProbeResult
  upstreamIdentityBypass?: UpstreamIdentityBypassProbeResult
  jwtAlgNone?: JwtAlgNoneProbeResult
  jwtAlgConfusion?: JwtAlgConfusionProbeResult
  rawErrors: string[]
  /**
   * Problems on the scanner's own side (for example a state directory it
   * could not write). Kept apart from rawErrors on purpose: those are read
   * as text the SERVER produced, and the scanner's own paths are not the
   * server's disclosure.
   */
  localErrors?: string[]
}

/**
 * Result of the SESSION-BINDING-001 probe. Two independent `initialize`
 * calls are made from the same source and the two returned
 * `Mcp-Session-Id` values are compared.
 *
 *   distinctSessions: server issued two different session IDs. Good.
 *   sameSession: both calls returned the SAME session ID. Means the
 *                server does not actually bind sessions to the init
 *                context — any client can walk into the same session.
 *                Related to CVE-2026-52869 (MCP Python SDK session
 *                confusion).
 *   noSession: server does not use session IDs at all. Check stays
 *              silent in this case.
 *   lowEntropy: both session IDs are distinct but at least one of them
 *               is shorter than 128 bits of equivalent entropy
 *               (< 22 base64-safe characters). Guessable session IDs
 *               are a well-known class of session-hijack precondition.
 *   inconclusive: probe could not complete (one of the two init calls
 *                 failed, or neither returned a session ID header).
 */
export interface SessionBindingProbeResult {
  attempted: boolean
  outcome: 'distinctSessions' | 'sameSession' | 'noSession' | 'lowEntropy' | 'inconclusive'
  firstSessionId?: string
  secondSessionId?: string
  reason?: string
}

/**
 * Result of the UPSTREAM-IDENTITY-BYPASS-001 probe. Sends tools/list to
 * an auth-required server with ONLY a forged identity header
 * (X-Upstream-User / X-Forwarded-User / X-Remote-User / X-User-Id) and
 * no Authorization bearer. If the server honors the forged header and
 * returns 200, the server is routing on client-supplied identity
 * instead of on its own upstream credential.
 *
 * Mirrors the IBM ContextForge CVE-2026-110278 and CVE-2026-110279
 * (CVSS 9.8) pattern where the gateway ignored per-server credentials
 * and let the client header replace the upstream identity.
 *
 *   rejected: server returned 401/403. Good.
 *   accepted: server returned 200. Critical — the forged identity was
 *             honored without a real bearer.
 *   inconclusive: anything else (5xx, network error, no probe
 *                 performed because server didn't require auth at all).
 *   notApplicable: server does not require auth, so the probe would
 *                  not distinguish a bug from the public-by-design
 *                  posture.
 */
export interface UpstreamIdentityBypassProbeResult {
  attempted: boolean
  outcome: 'rejected' | 'accepted' | 'inconclusive' | 'notApplicable'
  httpStatus?: number
  forgedHeader?: string
  reason?: string
}

/**
 * Result of the JWT-ALG-001 probe. Sends tools/list with Authorization:
 * Bearer <token> where the token is a JWT crafted with `{"alg":"none"}`
 * in the header and an EMPTY signature. A spec-compliant server rejects
 * this (RFC 7519 §6 + OAuth 2.1 §5.2). A server that accepts it has an
 * auth-bypass bug: any client can mint a token for any subject.
 *
 * The alg=none class is one of the oldest JWT vulnerabilities (first
 * published in 2015, revisited in CVE-2015-9235 class, reappears in
 * roughly one in ten JWT libraries that leak a default verifier).
 *
 *   rejected     server returned 401/403. Good.
 *   accepted     server returned 2xx with a tools/list response. Critical —
 *                the forged token was honored.
 *   inconclusive anything else (5xx, network error, non-2xx-non-401/403).
 *   notApplicable server does not require auth, so the probe would not
 *                 distinguish a bug from the public-by-design posture.
 */
export interface JwtAlgNoneProbeResult {
  attempted: boolean
  outcome: 'rejected' | 'accepted' | 'inconclusive' | 'notApplicable'
  httpStatus?: number
  reason?: string
}

/**
 * Result of the JWT-ALG-002 HS/RS confusion probe. When the authorization
 * server metadata has a `jwks_uri` with at least one RSA public key, the
 * probe fetches that key, re-encodes it as a PEM, and signs a HS256 JWT
 * using the PEM bytes as the HMAC secret. If the resource server does
 * not pin per-key algorithms, its verifier calls HMAC-SHA256 with the
 * known public key — and the signature matches.
 *
 * This is the "algorithm substitution" / "key confusion" attack
 * documented in CVE-2016-5431 and repeatedly rediscovered (Auth0 2019,
 * node-jsonwebtoken pre-9 defaults).
 *
 *   rejected     server returned 401/403.
 *   accepted     server returned 2xx. Critical.
 *   inconclusive anything else.
 *   notApplicable server advertises no jwks_uri, or no RSA key is present,
 *                 so the probe cannot be constructed.
 *   skipped      caller did not opt in (default), or no AS metadata.
 */
export interface JwtAlgConfusionProbeResult {
  attempted: boolean
  outcome: 'rejected' | 'accepted' | 'inconclusive' | 'notApplicable' | 'skipped'
  httpStatus?: number
  jwksUri?: string
  kidUsed?: string
  reason?: string
}

/**
 * Result of the headless OAuth probe battery. Opt-in via
 * `probeHeadlessOauth: true`. Registers a throw-away client via DCR,
 * then sends four authorization requests crafted to violate OAuth 2.1
 * requirements and records whether the server rejected each one.
 *
 * Powers PKCE-001, PKCE-002, IMPLICIT-001, REDIRECT-002.
 *
 * ProbeOutcome:
 *   skipped:      probe not attempted (no authorization_endpoint, DCR
 *                 failed, or caller did not opt in).
 *   rejected:     server redirected with ?error= / #error= (good).
 *   accepted:     server issued an authorization code despite the
 *                 OAuth 2.1 violation (BAD — the finding fires).
 *   inconclusive: server returned a consent page or unexpected status,
 *                 so we cannot tell what would happen on user approval.
 */
export interface HeadlessOauthResult {
  attempted: boolean
  authorizationEndpoint?: string
  dcrClientId?: string
  dcrOutcome: 'no-endpoint' | 'rejected' | 'network-error' | 'ok' | 'skipped'
  dcrReason?: string
  pkceMissing?: HeadlessProbeOutcome
  pkcePlain?: HeadlessProbeOutcome
  implicit?: HeadlessProbeOutcome
  redirectMismatch?: HeadlessProbeOutcome
}

export interface HeadlessProbeOutcome {
  outcome: 'skipped' | 'rejected' | 'accepted' | 'inconclusive'
  httpStatus?: number
  errorCode?: string
  reason?: string
}

/**
 * Result of the AUDIENCE-001 cross-audience token probe. When the user
 * supplies a bearer token minted for a DIFFERENT resource on the same
 * authorisation server, we send tools/list with it and record how the
 * server responded.
 *
 *   accepted:  server returned 2xx with a valid tools/list response.
 *              Means the server does NOT validate the `aud` claim, so
 *              any sibling resource at the same AS can replay tokens.
 *              AUDIENCE-001 critical.
 *   rejected:  server returned 401 or 403. Correct behaviour per
 *              RFC 8707. No finding.
 *   inconclusive: network error or non-2xx-non-401/403. We can't tell.
 *              AUDIENCE-001 info.
 */
/**
 * Result of the AUTH-006 Dynamic Client Registration loopback probe.
 * Registers a throw-away client with loopback redirect URIs
 * ("http://127.0.0.1:PORT/callback" and "http://localhost:PORT/callback")
 * to verify RFC 8252 Section 7.3 compliance — native/CLI MCP clients
 * can only complete an authorization code flow when the AS accepts
 * these redirect URIs with an arbitrary port.
 *
 *   accepted:    DCR returned 2xx, both loopback URIs registered.
 *                No finding.
 *   rejected:    DCR returned 400 "invalid_redirect_uri" (or similar).
 *                AUTH-006 high.
 *   inconclusive: non-2xx / non-400 (auth required, 5xx, network error).
 *                No finding; recorded for diagnostics.
 *   no-endpoint: authServer metadata has no registration_endpoint.
 *                No finding (AUTH-005 covers that).
 */
export interface DcrLoopbackResult {
  attempted: boolean
  outcome: 'accepted' | 'rejected' | 'inconclusive' | 'no-endpoint'
  httpStatus?: number
  reason?: string
}

export interface AudienceProbeResult {
  attempted: boolean
  outcome: 'accepted' | 'rejected' | 'inconclusive'
  httpStatus?: number
  reason?: string
}

/**
 * Result of the AUDIENCE-002 probe: tools/list is sent with a bearer
 * token whose JWT payload has NO `aud` claim at all. Catches servers
 * whose defensive validation is written as `if (aud && aud !== me) reject`
 * (missing aud makes the first condition false and skips the reject).
 * See Issue #5.
 */
export interface MissingAudProbeResult {
  attempted: boolean
  outcome: 'accepted' | 'rejected' | 'inconclusive'
  httpStatus?: number
  reason?: string
}

export interface ToolDescriptor {
  name: string
  description?: string
  scopes?: string[]
  inputSchema?: Record<string, unknown>
  /**
   * Per MCP 2026-07-28, tools may carry an `annotations` object with
   * `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`
   * and a human `title`. The spec and the MCP blog are blunt: these are
   * UX hints, not security guarantees — a server CAN set them to any
   * value. ANNOTATIONS-001 catches the case where the server is lying
   * (destructive-sounding name + destructiveHint:false, or write-looking
   * name + readOnlyHint:true).
   */
  annotations?: {
    title?: string
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
  /**
   * Result of calling this tool via tools/call. Populated only when the
   * crawler was explicitly allowed to invoke tools (opt-in via
   * probeToolCalls) AND the tool was classified safe-to-probe. Powers
   * POISONING-003 (tool-call result content scanning).
   */
  callProbe?: {
    attempted: boolean
    /**
     * `ok` the tool returned a result; `tool-error` the call was answered
     * but the tool reported an error (`isError: true`); `error` the call
     * failed at the HTTP or JSON-RPC layer; `skipped` not attempted.
     */
    outcome: 'ok' | 'tool-error' | 'skipped' | 'error'
    reason?: string
    content?: Array<{ type?: string; text?: string }>
    isError?: boolean
  }
}

/**
 * Resource advertised by the server. `uri`, `name` and `description` come
 * from resources/list; `contents` holds the text returned by a follow-up
 * resources/read when the crawler was allowed to fetch it. POISONING-002
 * scans all text fields for hidden Unicode and role-marker patterns.
 */
export interface ResourceDescriptor {
  uri: string
  name?: string
  description?: string
  mimeType?: string
  contents?: Array<{ uri?: string; mimeType?: string; text?: string }>
  /**
   * If this entry came from resources/templates/list, the raw RFC 6570
   * URI template string. Powers URITEMPLATE-001 (path traversal / unbounded
   * expansion checks).
   */
  uriTemplate?: string
}

/**
 * Prompt template advertised by the server. `arguments[].description`
 * comes from prompts/list; `messages[].content.text` is the materialised
 * example from prompts/get. Both are read as instruction context by the
 * model when a client uses the prompt, so POISONING-002 scans them with
 * the same patterns it applies to tool descriptions.
 */
export interface PromptDescriptor {
  name: string
  description?: string
  arguments?: Array<{ name?: string; description?: string; required?: boolean }>
  messages?: Array<{ role?: string; content?: { type?: string; text?: string } }>
}

/**
 * Pinned manifest stored on disk per server (hash + tool set), so we can
 * detect supply-chain-style updates between runs: new tools, description
 * changes, inputSchema changes.
 */
export interface ManifestEntry {
  serverId: string
  pinnedHash: string
  tools: ToolDescriptor[]
  firstSeen: string
  lastSeen: string
}

export type ManifestDeltaKind =
  | 'tool-added'
  | 'tool-removed'
  | 'description-changed'
  | 'input-schema-changed'
  // Fine-grained kinds emitted alongside 'input-schema-changed' for the same
  // tool (MANIFEST-001 keeps using the coarse kind, MANIFEST-002 reads the
  // fine-grained ones). `detail` carries the specifics named below.
  | 'param-added'           // detail: 'param: <name> (optional)' or 'param: <name> (required)'
  | 'param-removed'         // detail: 'param: <name>'
  | 'param-made-required'   // detail: 'param: <name>'
  | 'param-type-changed'    // detail: '<name>: <old-type> -> <new-type>'
  | 'param-enum-shrunk'     // detail: '<name>: removed [X, Y]'

export interface ManifestDeltaItem {
  kind: ManifestDeltaKind
  toolName: string
  detail?: string
}

export interface ManifestDelta {
  serverId: string
  pinnedHash: string
  currentHash: string
  changes: ManifestDeltaItem[]
  firstSeen: string
}

export interface SourceLanguageSeen {
  language: string
  files: number
  /** Up to three lexicographically first repo-relative paths, for evidence. */
  examples: string[]
}

export interface SourceLanguageCoverage {
  /**
   * Every source language the walk encountered, with file counts. Config
   * formats (JSON, YAML, .env) are not source languages. Counts include
   * files that were too large to read; skippedLargeCount covers those.
   */
  seen: SourceLanguageSeen[]
  /** Subset of `seen` languages the working-tree source checks parse. */
  readable: string[]
}

export interface DirectoryProbe {
  root: string
  files: Array<{ path: string; snippet?: string }>
  secretHits: Array<{ path: string; line: number; pattern: string; match: string; testData?: boolean }>
  /**
   * Secrets present in the repository's git history but no longer in
   * the current working tree. A commit that added an OpenAI key and
   * then rotated it out two commits later is still recoverable from
   * `git log -p`, so a secret rotation without a history rewrite is
   * NOT a fix. Powers SRC-GIT-SECRET-001.
   *
   * Populated only when the repo root contains a real `.git` directory
   * AND `git` is on PATH AND the walk didn't trip `maxBytesPerDiff`.
   * Each hit records the commit SHA (full, 40 chars), the ISO 8601
   * commit date, the committer email, the file path, the diff hunk
   * line number and the raw regex match (same shape as `secretHits`).
   * Current-tree hits are not duplicated here — they live in
   * `secretHits` and surface as SECRET-001.
   */
  gitHistorySecretHits?: Array<{
    commit: string
    committedAt: string
    authorEmail?: string
    path: string
    line: number
    pattern: string
    match: string
  }>
  /**
   * Diagnostic: how the history probe exited. Lets the check tell
   * "no history hits" (`probed`) from "could not probe" (every other
   * value) so a quiet pass isn't read as a clean one.
   */
  gitHistoryProbe?: {
    outcome: 'probed' | 'no-git-dir' | 'no-git-binary' | 'error' | 'truncated'
    commitsScanned?: number
    commitsSkipped?: number
    reason?: string
  }
  /**
   * Commits that edited a dependency manifest (package.json,
   * pyproject.toml, requirements*.txt, setup.cfg, Pipfile) but did
   * NOT touch the matching lockfile in the same commit. Reported by
   * SRC-DRIFT-001 as a supply-chain hygiene signal: a resolved
   * version can diverge between developer machines, CI runners and
   * production, letting a dependency bump reach prod without a
   * review trail. Only populated when the repo has a lockfile for
   * the ecosystem AT HEAD — a project that never adopted a lockfile
   * does not drift in this sense and is reported separately via
   * `manifestLockfileMissing`.
   */
  manifestDriftHits?: Array<{
    commit: string
    committedAt: string
    authorEmail?: string
    manifestPath: string
    manifestKind: 'npm' | 'python-req' | 'python-toml' | 'python-setup' | 'python-pipfile'
    expectedLockfile: string
    reason: 'manifest-without-lockfile-update'
  }>
  /**
   * Ecosystems whose manifest exists in HEAD but whose lockfile is
   * absent from HEAD entirely. Reported once per ecosystem by
   * SRC-DRIFT-001 at low severity — the project chose not to track
   * resolved versions, which is a looser hygiene posture than per-
   * commit drift. Empty when every manifest has a matching lockfile.
   */
  manifestLockfileMissing?: Array<{
    ecosystem: 'npm' | 'python'
    manifestPath: string
  }>
  envVarsUsed: string[]
  secretEnvVarsUsed: string[]
  hasRefreshTokenPath: boolean
  scopeManifest?: Record<string, string[]>
  shellExecCallSites?: ShellExecCallSite[]
  dependencyManifests?: DependencyManifest[]
  /**
   * True when the walk hit `maxFiles` before finishing. Surfaces as a
   * PROBE finding so a scan on a large repo cannot be misread as "clean"
   * when 840 files (of 2,840) were silently skipped.
   */
  truncated?: boolean
  /**
   * Count of files skipped because they exceeded `maxBytesPerFile`. Also
   * surfaced as info so a 560 KB `server.js` is not silently missed.
   */
  skippedLargeCount?: number
  /**
   * Transport signals extracted from the scanned source. Powers
   * SRC-DEP-001's reachability downgrade: a CVE that only bites over
   * streamable-HTTP is less urgent on a stdio-only server.
   */
  transportSignals?: {
    streamableHttp: boolean
    sse: boolean
    stdio: boolean
  }
  /**
   * Which source languages the walk saw and which of those the
   * working-tree source checks can read. Drives SRC-COVERAGE-001 so a
   * Rust or Go repository gets an explicit "not checked" info finding
   * instead of an "all clean" report.
   */
  sourceLanguages?: SourceLanguageCoverage
}

/**
 * A single call site in the scanned repository where source code passes
 * argument-derived data into a shell or subprocess. Powers SRC-SHELL-001.
 *
 * The probe collects the raw site; the check reads `area` + `hasHandler
 * ContextInFile` + `firstArgKind` to decide severity. A call site inside
 * a release script with a literal command stays at low; a call site
 * inside an MCP tool handler with a dynamic argument is critical.
 *
 *   kind:
 *     js-exec           child_process.exec[Sync] with dynamic first arg
 *     js-spawn-shell    spawn/spawnSync/execFile with /bin/sh + -c + non-literal,
 *                       or any spawn-family call whose argv is dynamic AND the
 *                       options object has a truthy `shell`
 *     js-exec-async     execa / execaCommand / shelljs.exec with dynamic arg
 *     js-eval           eval / new Function / vm.run* with dynamic arg
 *     py-subprocess     subprocess.run/call/check_call/check_output/Popen/
 *                       getoutput/getstatusoutput with shell=True + dynamic
 *     py-asyncio-shell  asyncio.create_subprocess_shell with dynamic arg
 *     py-os-system      os.system / os.popen with dynamic arg
 *     py-pty-spawn      pty.spawn / pty.fork with shell command
 *
 *   area:
 *     handler   file contains an MCP tool/resource registration
 *               (`server.tool(`, `@mcp.tool`, `setRequestHandler(CallTool…`)
 *     build     file sits under scripts/, tools/, .github/, bin/, build/,
 *               or is a build/release filename (postinstall.*, setup.py’s
 *               scripts entry, release.*, bump.*, publish.*)
 *     test      file is a test or fixture (handled by the walker, so only
 *               applies to a site that slipped through)
 *     other     everything else (library code, utilities, CLI entry)
 *
 *   firstArgKind:
 *     literal   the first argument is a plain non-f/non-template string
 *     dynamic   the first argument is interpolated, concatenated, a
 *               variable, or the call itself wraps a template string
 *
 *   hasSanitizer:
 *     true if a known sanitiser wraps the dynamic part
 *     (`shlex.quote`, `shell-quote.quote`, `shellescape`, `Number(`,
 *     `parseInt(`, literal-only ternary).
 *
 *   taintSource:
 *     name of the first interpolated identifier, preserved for the
 *     downgrade heuristic. When present, every interpolated expression
 *     in the site's string was captured into `allTaintSources`; the
 *     check downgrades only when *every* source is a module-level
 *     constant (ALL_CAPS or _PATH/_BIN/_CMD/_EXECUTABLE suffix).
 */
export interface ShellExecCallSite {
  path: string
  line: number
  kind:
    | 'js-exec'
    | 'js-spawn-shell'
    | 'js-exec-async'
    | 'js-eval'
    | 'py-subprocess'
    | 'py-asyncio-shell'
    | 'py-os-system'
    | 'py-pty-spawn'
  snippet: string
  area: 'handler' | 'build' | 'test' | 'other'
  firstArgKind: 'literal' | 'dynamic'
  hasHandlerContextInFile: boolean
  hasSanitizer?: boolean
  taintSource?: string
  allTaintSources?: string[]
}

/**
 * A parsed dependency manifest in the scanned repository. Powers
 * SRC-DEP-001.
 *
 *   kind:
 *     npm        package.json
 *     npm-lock   package-lock.json / pnpm-lock.yaml / yarn.lock / bun.lock
 *     python-req requirements*.txt / constraints.txt / requirements*.in
 *     python-toml pyproject.toml ([project] + [tool.poetry.dependencies] +
 *                 [project.optional-dependencies] + [dependency-groups])
 *     python-lock uv.lock / poetry.lock / pdm.lock / Pipfile.lock
 *
 * Each `deps` entry records `name`, `versionSpec` (as-written) and, when
 * present, `extras` (e.g. `['cli']` for `mcp[cli]`) and `marker` (PEP 508
 * env marker). `evaluated: 'not-registry'` tells the check to aggregate
 * the entry into a single info finding per repo rather than evaluate the
 * spec; this covers `catalog:`, `workspace:*`, `file:`, `link:`, git URLs,
 * tarball URLs, `latest`, `next`, and `*`.
 *
 * `resolvedVersions` maps package name → version string pulled from the
 * most authoritative lockfile that sits next to this manifest (or at the
 * repo root for pnpm / uv). An entry wins over the spec: a `^1.25.2`
 * range with a lockfile-resolved `1.32.0` evaluates against 1.32.0, not
 * against the range's floor.
 */
export interface DependencyManifest {
  path: string
  kind: 'npm' | 'npm-lock' | 'python-req' | 'python-toml' | 'python-lock'
  deps: Array<{
    name: string
    versionSpec: string
    extras?: string[]
    marker?: string
    evaluated?: 'not-registry'
    source?: 'dependencies' | 'devDependencies' | 'peerDependencies' | 'optionalDependencies'
  }>
  resolvedVersions?: Record<string, string>
}

export interface TargetSnapshot {
  kind: TargetKind
  target: string
  remote?: RemoteProbe
  directory?: DirectoryProbe
  stdio?: StdioProbe
  capturedAt: string
}

/**
 * Snapshot of an MCP server reached over stdio (child-process) transport.
 *
 * This is what Claude Desktop and most local MCP clients use. There is
 * no HTTP endpoint, so OAuth-related checks (AUTH-*, AUDIENCE-001, SCOPE-*)
 * do not apply. What stdio DOES give us is a tool list, which lets
 * MANIFEST-001 catch supply-chain-style updates (new write tool, changed
 * description, inputSchema permission escalation) between runs.
 */
export interface StdioProbe {
  /** tools/list was answered with a JSON-RPC error: refused, not empty. */
  toolsListError?: string
  /** The paginated tool list could not be read to the end. */
  toolsListIncomplete?: { pagesRead: number; reason: string }
  /** Raw command string the user passed in (e.g. "npx -y @foo/mcp /tmp"). */
  command: string
  /** Parsed binary path and args. */
  binary: string
  args: string[]
  /** Did the child process spawn without an immediate exec failure? */
  spawned: boolean
  /** Did initialize round-trip successfully? */
  initializeOk: boolean
  /** Did tools/list round-trip successfully? */
  toolsListOk: boolean
  tools: ToolDescriptor[]
  /** Final exit code of the child, if it had already exited when we checked. */
  exitCode?: number
  /** First N characters of stderr, useful for diagnosing silent failures. */
  stderrSnippet?: string
  manifestDelta?: ManifestDelta
  rawErrors: string[]
  /**
   * Problems on the scanner's own side (for example a state directory it
   * could not write). Kept apart from rawErrors on purpose: those are read
   * as text the SERVER produced, and the scanner's own paths are not the
   * server's disclosure.
   */
  localErrors?: string[]
}

/**
 * How the finding was established. Added in audit-core 0.12.0 after
 * TC Antony (RagLeap, design partner) asked for enterprise-security-report
 * shape where confirmed source hits, runtime-verified behaviours and
 * potential false positives are not conflated.
 *
 *   source-confirmed: a deterministic static read of server metadata, a
 *                     code file, or a declared annotation. No ambiguity
 *                     about the signal; the only question is whether it
 *                     means in context what the check thinks it means.
 *
 *   runtime-verified: an active probe observed the server actually
 *                     behave this way (e.g. POSTed tools/list without a
 *                     token and got 200, sent a crafted /authorize and
 *                     got a code back). The server is doing the thing.
 *
 *   potential-fp:     a pattern matched but the context (test fixture
 *                     path, env.example filename, placeholder marker)
 *                     suggests the match may not be a real instance of
 *                     the problem. Downgraded but kept in output so a
 *                     human reviewer can decide.
 */
export type FindingVerification = 'source-confirmed' | 'runtime-verified' | 'potential-fp'

export interface Finding {
  id: string
  severity: Severity
  confidence: Confidence
  title: string
  evidence: string
  fix: string
  docsUrl: string
  /**
   * The five fields below are the audit-core 0.12.0 "Finding Schema v2"
   * contract, required on every finding so downstream consumers (TC
   * Antony's engineering team, SARIF-importing scanners, our own web
   * pages and the dashboard) can render them consistently without each
   * check reinventing the shape. The three new fields on top of the
   * legacy (evidence, fix) are filled from check-metadata.ts defaults
   * when a check does not set them inline.
   */
  verification: FindingVerification
  affectedComponents: string[]
  reproductionSteps: string
  remediation: string
  autofixTemplate?: string
}

/**
 * What a check's run() may return. The four fields the Finding Schema v2
 * requires (verification, affectedComponents, reproductionSteps,
 * remediation) are OPTIONAL here so individual checks do not need to fill
 * them inline — the enrichment layer fills missing ones from
 * check-metadata.ts before the AuditReport is built. Checks that want to
 * override the metadata defaults can still set any of the four fields.
 */
export type CheckOutput = Omit<Finding, 'verification' | 'affectedComponents' | 'reproductionSteps' | 'remediation'>
  & Partial<Pick<Finding, 'verification' | 'affectedComponents' | 'reproductionSteps' | 'remediation'>>

export interface Check {
  id: string
  severity: Severity
  title: string
  run: (snapshot: TargetSnapshot) => CheckOutput[]
}

export interface AuditReport {
  target: string
  kind: TargetKind
  findings: Finding[]
  summary: Record<Severity, number>
  durationMs: number
  capturedAt: string
  snapshot: TargetSnapshot
}
