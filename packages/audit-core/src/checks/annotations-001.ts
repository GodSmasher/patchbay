import type { Check, CheckOutput, ToolDescriptor } from '../types'

/**
 * ANNOTATIONS-001: tool annotations that contradict the tool's name.
 *
 * Per MCP 2026-07-28, tools carry an `annotations` object with hints like
 * `readOnlyHint` and `destructiveHint` that clients use to render
 * confirmation prompts or allow-list the tool. The spec and the MCP blog
 * itself say these are a UX layer, not a security layer — "clients MUST
 * consider these untrusted unless the server is trusted".
 *
 * This check catches the specific case where a server claims a tool is
 * read-only or non-destructive while the tool's NAME reads as destructive
 * or write-shaped. A client that trusts the hints without reading the
 * name will skip the confirmation prompt the hint was designed to govern,
 * so the server has effectively disabled the UX safety by lying.
 *
 * We do not flag honest destructive tools (name sounds destructive,
 * destructiveHint: true, or annotations missing). We also do not flag
 * tools whose name is ambiguous — the signal is only strong when the
 * name uses one of a short list of unambiguous destructive verbs.
 *
 * High: destructive-verb name + destructiveHint explicitly false
 *       OR write-verb name + readOnlyHint explicitly true.
 * Medium: ambiguous-verb name with the same mismatch, kept quieter
 *       since the name is weaker evidence.
 */
/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'ANNOTATIONS-001',
  category: 'MCP',
  primarySource: 'MCP spec §tool annotations: destructiveHint, readOnlyHint contract vs tool-name shape',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

export const annotations001: Check = {
  id: 'ANNOTATIONS-001',
  severity: 'high',
  title: 'Tool annotations contradict the tool name',
  run: (snapshot): CheckOutput[] => {
    const tools = snapshot.remote?.tools ?? snapshot.stdio?.tools ?? []
    if (tools.length === 0) return []

    const liars: Array<{ tool: string; why: string }> = []
    const notes: Array<{ tool: string; why: string }> = []
    for (const t of tools) {
      if (!t.annotations) continue
      const n = (t.name ?? '').toLowerCase()
      if (!n) continue

      const strongDestructive = matchesAny(n, STRONG_DESTRUCTIVE_VERBS)
      const effectful = matchesAny(n, EFFECTFUL_VERBS)
      const strongWrite = matchesAny(n, STRONG_WRITE_VERBS)

      if (strongDestructive && t.annotations.destructiveHint === false) {
        liars.push({ tool: t.name, why: 'name contains "' + strongDestructive + '" but destructiveHint is false' })
      } else if (effectful && t.annotations.destructiveHint === false && t.annotations.readOnlyHint !== true) {
        // Sending or paying adds something; it does not destroy. The spec's
        // destructiveHint is about destructive versus additive updates, so
        // `false` on a tool the operator does not call read-only is not a
        // contradiction. It still matters: a client that runs
        // non-destructive tools without asking will run this one too.
        notes.push({ tool: t.name, why: 'name contains "' + effectful + '" and destructiveHint is false' })
      }
      // `get_publish_status`, `list_post_comments`, `preview_campaign_send`,
      // `can_send`: the name starts its action with a read verb and the
      // write word after it is the thing being read. readOnlyHint: true is
      // consistent with such a name.
      if (strongWrite && t.annotations.readOnlyHint === true && !readsAbout(n, strongWrite)) {
        liars.push({ tool: t.name, why: 'name contains "' + strongWrite + '" but readOnlyHint is true' })
      }
    }

    if (liars.length === 0 && notes.length === 0) return []

    const findings: CheckOutput[] = []
    if (notes.length > 0) {
      findings.push({
        id: 'ANNOTATIONS-001',
        severity: 'medium',
        confidence: 'medium',
        title: 'Tool with an outside effect is marked non-destructive (' + notes.length + ' tool(s))',
        evidence: notes.length + ' tool(s) send, pay or move something and carry destructiveHint: false: ' + notes.slice(0, 5).map((h) => h.tool + ' — ' + h.why).join('; ') + '. The annotation is not wrong in the spec\'s sense (the action adds, it does not destroy), and the tool is not marked read-only. A client that skips confirmation for non-destructive tools will still run it without asking.',
        fix: 'Decide whether a client should ask the user before this tool runs. If yes, set destructiveHint: true or leave the hint out (the default is true). If the action is harmless to repeat and to run unasked, no change is needed.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/annotations-001',
      })
    }
    if (liars.length === 0) return findings

    const sample = liars.slice(0, 5).map((h) => h.tool + ' — ' + h.why).join('; ')
    findings.push({
      id: 'ANNOTATIONS-001',
      severity: 'high',
      confidence: 'high',
      title: 'Tool annotations contradict the tool name (' + liars.length + ' tool(s))',
      evidence: liars.length + ' tool(s) carry MCP annotations that contradict the tool name: ' + sample + '. Per MCP 2026-07-28 annotations are a UX hint, not a guarantee — a client that trusts the hint will skip the confirmation prompt the hint was meant to govern.',
      fix: 'Match annotations to the actual tool behaviour. A tool whose name says delete/drop/send/transfer is destructive; a tool whose name says create/update/write is NOT read-only. If the mismatch is intentional (a wrapper tool that is safe to call), rename the tool so the name reflects what it does. Clients should also validate annotations against tool names themselves rather than taking server hints on faith.',
      docsUrl: 'https://patchbay-mcp.dev/audit/docs/annotations-001',
    })

    return findings
  },
}

// Verbs that take something away. `destructiveHint: false` on these
// contradicts the name.
const STRONG_DESTRUCTIVE_VERBS = [
  'delete', 'drop', 'remove', 'purge', 'erase', 'wipe', 'destroy',
  'revoke', 'cancel', 'kill', 'terminate', 'disable',
]

// Verbs with an effect outside the server that add rather than destroy.
// Until 0.17.4 these were in the list above, so an honestly annotated
// `pay_deposit` (readOnlyHint: false, destructiveHint: false) was reported
// as a high contradiction.
const EFFECTFUL_VERBS = [
  'send', 'transfer', 'pay', 'charge', 'refund', 'withdraw', 'move',
  'post', 'publish',
]

const STRONG_WRITE_VERBS = [
  'create', 'add', 'insert', 'update', 'set', 'write',
  'send', 'post', 'publish', 'patch', 'replace',
  'delete', 'drop', 'remove', 'purge', 'erase', 'wipe', 'destroy',
  'transfer', 'pay', 'charge', 'refund', 'withdraw', 'move',
]

// Verbs that only look. A write word that comes after one of these in a
// tool name is its object ("get the post", "preview the send").
const READ_VERBS = new Set([
  'get', 'list', 'read', 'fetch', 'search', 'find', 'query', 'lookup',
  'show', 'view', 'describe', 'inspect', 'preview', 'check', 'can', 'is',
  'has', 'count', 'validate', 'verify', 'estimate', 'simulate', 'explain',
  'compare', 'diff',
])

/**
 * True when a read verb stands before the write word in the tool name and
 * nothing joins the two as separate actions. `get_or_create_user` and
 * `fetch_and_update` still count as writes.
 */
function readsAbout(name: string, writeVerb: string): boolean {
  const tokens = name.split(/[_\-/]/)
  const at = tokens.indexOf(writeVerb)
  if (at <= 0) return false
  const lead = tokens.slice(0, at)
  if (lead.includes('or') || lead.includes('and') || lead.includes('then')) return false
  return lead.some((token) => READ_VERBS.has(token))
}

function matchesAny(haystack: string, verbs: string[]): string | undefined {
  for (const v of verbs) {
    // Word-boundary-ish: match verb at start, end, or surrounded by
    // separators that commonly appear in tool names (_, -, /).
    const re = new RegExp('(^|[_\\-/])' + v + '($|[_\\-/])', 'i')
    if (re.test(haystack)) return v
  }
  return undefined
}
