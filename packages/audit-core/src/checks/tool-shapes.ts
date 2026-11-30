// Mutating verbs: tool names containing these are considered state-changing
// at the tool-shape level. Unauthenticated exposure of a WRITES-shaped tool
// is at least worth flagging, but severity depends on whether the mutation
// is *heavy* (persistent third-party state) or *scaffolding* (client-local
// developer helper) — see HEAVY_WRITES / SCAFFOLDING below.
export const WRITES = new Set([
  'create', 'update', 'delete', 'send', 'pay', 'charge', 'transfer', 'execute',
  'run', 'post', 'put', 'patch', 'destroy', 'remove', 'insert', 'write',
  'add', 'set', 'kill', 'stop', 'deploy', 'publish',
])

// Heavy-write verbs: a strict subset of WRITES that implies mutating the
// caller's or a third party's persistent state — the kind of mutation that
// AUTH-001 critical is really meant to flag (data loss, credential theft,
// money movement). Unauthenticated exposure of a heavy-write tool is a
// genuine credential-theft / integrity risk.
export const HEAVY_WRITES = new Set([
  'create', 'update', 'delete', 'send', 'pay', 'charge', 'transfer',
  'post', 'put', 'patch', 'destroy', 'remove', 'insert', 'write',
  'deploy', 'publish', 'cancel', 'refund', 'approve', 'revoke',
  'invite', 'archive', 'restore',
])

// Scaffolding verbs: tool names containing these — and ONLY these — describe
// local client-side initialization or dev-help (scaffold a project, start a
// local app, run an example SQL query the client executes). They don't
// mutate caller or third-party persistent state. AUTH-001 downgrades from
// critical to high when the server's only WRITES-shaped tools match this
// set and no HEAVY_WRITES verb appears.
//
// Examples this catches: `start_convex_app`, `run_example`, `init_template`,
// `execute_sql` (client-local by convention: scanner cannot prove the SQL
// runs against third-party state without issuing a destructive call). Heavy-
// write intent names like `send_payment`, `delete_user` still flag critical.
export const SCAFFOLDING = new Set([
  'scaffold', 'init', 'bootstrap', 'start', 'run', 'execute', 'stop', 'kill',
  'add', 'set',
])

export const READS = new Set([
  'get', 'list', 'read', 'search', 'find', 'query', 'fetch', 'lookup',
  'describe', 'show', 'inspect', 'view', 'explain',
])

export function tokens(name: string): string[] {
  return name.toLowerCase().split(/[_\-\s./]+/).filter(Boolean)
}

export function isWrite(name: string): boolean {
  return tokens(name).some((t) => WRITES.has(t))
}

export function isHeavyWrite(name: string): boolean {
  return tokens(name).some((t) => HEAVY_WRITES.has(t))
}

export function isScaffoldingOnly(name: string): boolean {
  const ts = tokens(name)
  const hasScaffold = ts.some((t) => SCAFFOLDING.has(t))
  const hasHeavy = ts.some((t) => HEAVY_WRITES.has(t))
  return hasScaffold && !hasHeavy
}

export function isRead(name: string): boolean {
  return tokens(name).some((t) => READS.has(t))
}

export function hasWriteTools(tools: Array<{ name: string }>): boolean {
  return tools.some((t) => isWrite(t.name))
}

export function hasHeavyWriteTools(tools: Array<{ name: string }>): boolean {
  return tools.some((t) => isHeavyWrite(t.name))
}

/**
 * True when the server has annotated every tool with `readOnlyHint: true`
 * and no tool with `destructiveHint: true`. This is an operator-declared
 * signal per MCP 2026-07-28 that the whole surface is read-only. We treat
 * it as public-by-design evidence even when tool names are write-shaped,
 * because the operator explicitly asserted the semantics.
 *
 * MCP spec says annotations are UX hints not security guarantees — a
 * server CAN lie. ANNOTATIONS-001 fires on name-vs-annotation
 * contradictions, so a server that sets readOnlyHint: true on a tool
 * literally named `delete_user` still catches a medium finding; AUTH-001's
 * downgrade is not a free pass.
 *
 * Empty tools list returns false: zero tools proves nothing about intent.
 */
export function allToolsReadOnlyAnnotated(
  tools: Array<{ annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }>,
): boolean {
  if (tools.length === 0) return false
  return tools.every((t) => {
    const a = t.annotations
    if (!a) return false
    if (a.readOnlyHint !== true) return false
    if (a.destructiveHint === true) return false
    return true
  })
}

/**
 * True when a server's tools/list looks like a public read-only catalog
 * (docs, search index, content lookup): every exposed tool name contains
 * at least one read verb (get/list/search/read/fetch/query/...) OR carries
 * no write-shaped token at all. One single write-shaped tool rules this
 * out, no matter how many read tools surround it.
 *
 * Used by AUTH-001 to auto-downgrade the finding from critical to info
 * when the server didn't explicitly declare /.well-known/ai-catalog.json
 * public-by-design but shows the shape of a docs/catalog server. This is
 * the pattern behind the operator complaints on 2026-11-29 (Wave docs
 * endpoint, SimFuse catalog) where the raw AUTH-001 rule mis-graded the
 * server F.
 *
 * Empty tools list returns false: zero tools proves nothing about intent.
 */
export function isReadOnlyCatalog(tools: Array<{ name: string }>): boolean {
  if (tools.length === 0) return false
  return tools.every((t) => {
    const toks = tokens(t.name)
    if (toks.some((x) => WRITES.has(x))) return false
    return true
  })
}
