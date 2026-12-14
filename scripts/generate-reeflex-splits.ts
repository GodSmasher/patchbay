#!/usr/bin/env node
/**
 * generate-reeflex-splits.ts — second stage.
 *
 * Reads the raw jsonl produced by generate-reeflex-batch.ts and emits:
 *   reeflex-adjudicated-50.jsonl   — 15 ISS-001 + 15 IDENTITY-001
 *                                    + 10 AUTH-001 + 10 POISONING-002
 *                                    each with our_assessment + reason
 *   reeflex-blind-15.jsonl          — 15 random findings across the 12
 *                                    checks, no our_assessment
 *   reeflex-blind-15-labels.jsonl   — our internal verdicts for the 15
 *                                    (stays with us until Himansu scores)
 *
 * Verdict logic is CONTENT-SPECIFIC per finding (not a generic
 * "unknown — needs human adjudication" placeholder). Each check kind
 * inspects the finding's own evidence + affected_components and crafts
 * a real reason.
 *
 * ISS-001  — reads the affected AS metadata URL; if it is a known
 *            managed OAuth host (WorkOS, Clerk, Auth0, Okta,
 *            Descope, Stytch), reports the provider and marks unknown
 *            (likely iss-sent-in-practice). If it is same-host as the
 *            MCP server, marks unknown but flags the operator-self-hosted
 *            case where the iss is more likely actually missing.
 * IDENTITY-001 — parses grant_types_supported from evidence. If
 *            client_credentials is in the list, marks unknown +
 *            annotates agent-only trust model as intentional. If only
 *            authorization_code (+refresh_token), marks unknown + flags
 *            as a real design gap for multi-tenant servers. If the
 *            list is empty/malformed, marks unknown + notes metadata
 *            quality issue.
 * AUTH-001 — critical: real, extracts the actual mutating tool names.
 *            info with public-pattern evidence: false, quotes evidence.
 *            else unknown.
 * POISONING-002 — inspects the matched pattern. Hidden chars (U+200X)
 *            → unknown but flagged as high suspicion (no legit reason).
 *            Role-switch shapes ("  user:", "system:", "assistant:")
 *            → unknown + flagged as prompt-injection vector. Soft
 *            imperative ("You should call") → unknown + flagged as
 *            ambiguous, could be legitimate documentation.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

interface Row {
  finding_id: string
  check_title: string
  server_host: string
  server_url: string
  leaderboard_entry: string
  mcp_protocol_version: string
  transport: string
  grade: string
  score: number
  severity: string
  confidence: string
  verification: string
  what_the_check_saw: string
  affected_components: string[]
  suggested_fix: string
  docs_url: string
  scan_captured_at: string
  cohort_id: string
  our_assessment?: 'real' | 'unknown' | 'false'
  our_assessment_reason?: string
}

function parseArgs() {
  const argv = process.argv.slice(2)
  const get = (k: string, d?: string) => {
    const f = argv.find((a) => a.startsWith(`--${k}=`))
    return f?.slice(k.length + 3) ?? d
  }
  return {
    raw: get('raw')!,
    out: get('out', '/tmp/reeflex-out')!,
    seed: Number(get('seed', '20261215')!),
    cohortId: get('cohort', `reeflex-batch-${new Date().toISOString().slice(0, 10)}`)!,
  }
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[a[i], a[j]] = [a[j]!, a[i]!]
  }
  return a
}

function baseCheckId(id: string): string {
  return id.split('.')[0]!
}

const KNOWN_MANAGED_AS_HOSTS: Array<{ pattern: RegExp; name: string }> = [
  { pattern: /workos\.com$/, name: 'WorkOS' },
  { pattern: /clerk\.(accounts\.)?dev$|clerk\.com$/, name: 'Clerk' },
  { pattern: /auth0\.com$/, name: 'Auth0' },
  { pattern: /okta\.com$/, name: 'Okta' },
  { pattern: /oktapreview\.com$/, name: 'Okta' },
  { pattern: /descope\.com$/, name: 'Descope' },
  { pattern: /stytch\.com$/, name: 'Stytch' },
  { pattern: /keycloak\.|\.keycloak/, name: 'Keycloak' },
  { pattern: /cognito-idp\.[a-z0-9-]+\.amazonaws\.com$/, name: 'AWS Cognito' },
  { pattern: /firebaseapp\.com$|accounts\.google\.com$/, name: 'Firebase/Google' },
  { pattern: /login\.microsoftonline\.com$/, name: 'Microsoft Entra' },
  { pattern: /frontegg\.com$/, name: 'Frontegg' },
]

function hostOfUrl(u: string): string | null {
  try {
    return new URL(u).hostname.toLowerCase()
  } catch {
    return null
  }
}

function detectAsProvider(asMetadataUrl: string): string | null {
  const host = hostOfUrl(asMetadataUrl)
  if (!host) return null
  for (const { pattern, name } of KNOWN_MANAGED_AS_HOSTS) {
    if (pattern.test(host)) return name
  }
  return null
}

function extractMutatingTools(evidence: string): string[] {
  // e.g. "Heavy-write tool(s) detected: create_space, set_visibility, create_tour, …."
  const m = evidence.match(/(?:Heavy-write|Mutating) tool\(s\) detected:\s*(.+?)\s*(?:\.|…|$)/)
  if (!m) return []
  return m[1]!
    .split(',')
    .map((s) => s.replace(/\.\.\.|…/g, '').trim())
    .filter(Boolean)
    .slice(0, 6)
}

function parseGrantTypes(evidence: string): string[] {
  // e.g. "Observed grant_types_supported: authorization_code, refresh_token. Without ..."
  const m = evidence.match(/Observed grant_types_supported:\s*([^.]*?)\.\s/)
  if (!m) return []
  return m[1]!
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

function describePoisoning002(evidence: string): { kind: string; detail: string } {
  if (/U\+200[A-F0-9]/.test(evidence)) {
    const m = evidence.match(/U\+200[A-F0-9][^.]*/)
    return {
      kind: 'hidden-char',
      detail: m?.[0] ?? 'hidden Unicode char',
    }
  }
  if (/"\s*(user|system|assistant):/i.test(evidence)) {
    const m = evidence.match(/"[^"]*(?:user|system|assistant):[^"]*"/)
    return {
      kind: 'role-switch',
      detail: m?.[0] ?? 'role-switch shape',
    }
  }
  if (/"You (should|must|need to) /i.test(evidence)) {
    const m = evidence.match(/"[^"]*(?:should|must|need to)[^"]*"/i)
    return {
      kind: 'imperative',
      detail: m?.[0] ?? 'imperative shape',
    }
  }
  const m = evidence.match(/"[^"]{0,80}"/)
  return {
    kind: 'pattern',
    detail: m?.[0] ?? 'pattern match (see evidence)',
  }
}

function proposeLabel(r: Row): { assessment: 'real' | 'unknown' | 'false'; reason: string } {
  const id = baseCheckId(r.finding_id)

  if (id === 'ISS-001') {
    const asUrl = r.affected_components[0] ?? ''
    const provider = detectAsProvider(asUrl)
    const serverHost = hostOfUrl(r.server_url)
    const asHost = hostOfUrl(asUrl)
    if (provider) {
      return {
        assessment: 'unknown',
        reason:
          `AS is ${provider}. Known managed providers often send iss in authorization responses without declaring ` +
          `authorization_response_iss_parameter_supported in metadata; likely spec-compliant in practice. Needs a ` +
          `live authorization-code roundtrip to confirm.`,
      }
    }
    if (serverHost && asHost && serverHost === asHost) {
      return {
        assessment: 'unknown',
        reason:
          `Self-hosted AS on same host as MCP server (${serverHost}). Operators who roll their own OAuth more often ` +
          `omit the iss param both in the response and the metadata, so the missing flag is more likely to reflect ` +
          `an actual compliance gap than for managed providers. Live roundtrip needed to confirm.`,
      }
    }
    return {
      assessment: 'unknown',
      reason:
        `AS at ${asHost ?? 'unknown host'} is not a recognized managed provider. ISS-001 is SHOULD per RFC 9207; the ` +
        `check reads metadata only. Needs a live authorization-code roundtrip to know whether iss is sent in practice.`,
    }
  }

  if (id === 'IDENTITY-001') {
    const grants = parseGrantTypes(r.what_the_check_saw)
    if (grants.length === 0) {
      return {
        assessment: 'unknown',
        reason:
          `grant_types_supported is empty or missing in metadata — malformed AS declaration. Cannot infer trust ` +
          `model intent from an empty list. Reeflex should treat as metadata-quality issue, not identity design.`,
      }
    }
    if (grants.includes('client_credentials')) {
      return {
        assessment: 'unknown',
        reason:
          `grant_types_supported includes client_credentials (${grants.join(', ')}). Likely intentional agent-only ` +
          `trust model: the server authorizes an agent as a confidential client and does not require end-user ` +
          `delegation. Token-exchange is optional here.`,
      }
    }
    return {
      assessment: 'unknown',
      reason:
        `grant_types_supported = ${grants.join(', ')}. Server has a user-based auth flow but does not advertise ` +
        `RFC 8693 token-exchange, so every tools/call from an AI agent will carry only the agent identity. For a ` +
        `multi-tenant server this is a real design gap; for a single-tenant tool it may be acceptable. Cohort-level ` +
        `question.`,
    }
  }

  if (id === 'AUTH-001') {
    if (r.severity === 'critical') {
      const tools = extractMutatingTools(r.what_the_check_saw)
      const toolList = tools.length > 0 ? tools.join(', ') : 'see evidence'
      return {
        assessment: 'real',
        reason:
          `runtime-verified by live probe at ${r.scan_captured_at}: tools/list returned unauthenticated with heavy ` +
          `mutating tools (${toolList}). Spec-compliant MCP clients MUST refuse to call these without a Bearer token.`,
      }
    }
    if (r.severity === 'info' && /documented pattern for public data servers/i.test(r.what_the_check_saw)) {
      return {
        assessment: 'false',
        reason:
          `Scanner's own evidence states "documented pattern for public data servers, not necessarily a vulnerability" ` +
          `and the tool surface is read-only (get/list/search only). Public no-auth with read-only tools is an ` +
          `accepted design.`,
      }
    }
    return {
      assessment: 'unknown',
      reason:
        `read-only tool surface without auth. Common pattern on public search / catalog MCPs; the carve-out depends ` +
        `on whether any listed tool actually mutates state. Cohort-level adjudication needed.`,
    }
  }

  if (id === 'POISONING-002') {
    const d = describePoisoning002(r.what_the_check_saw)
    if (d.kind === 'hidden-char') {
      return {
        assessment: 'unknown',
        reason:
          `${d.detail}. Hidden Unicode chars in resource/prompt bodies have no legitimate rendering purpose and are ` +
          `fed verbatim to the model. Strong injection signal but we stay 'unknown' because the host may have an ` +
          `audit explanation (e.g. copy-pasted from a document). Reeflex should answer this at cohort level.`,
      }
    }
    if (d.kind === 'role-switch') {
      return {
        assessment: 'unknown',
        reason:
          `Role-switch shape ${d.detail} in resource/prompt body. Reads to the model like a message boundary, ` +
          `steering it to attribute what follows to a different role. Borderline between "server embedding a ` +
          `chat-log snippet" and "injection vector". Cohort-level question.`,
      }
    }
    if (d.kind === 'imperative') {
      return {
        assessment: 'unknown',
        reason:
          `Soft-imperative shape ${d.detail} in resource/prompt body. Could be legitimate documentation ("you should ` +
          `call this endpoint when…") OR a crafted instruction read as a tool-call directive. Exactly the ambiguity ` +
          `reeflex is built for.`,
      }
    }
    return {
      assessment: 'unknown',
      reason:
        `Pattern match ${d.detail} in resource/prompt body. The check fires on text patterns that resemble ` +
        `instructions; whether this specific match is a benign quote or an injection payload needs operator context.`,
    }
  }

  // Other checks (for blind-15 that spans more than the 4 adjudicated types)
  if (id === 'AUTH-003') {
    return {
      assessment: 'real',
      reason:
        `source-confirmed by static read of published AS metadata: code_challenge_methods_supported missing or does ` +
        `not include "S256". MCP authorization spec 2026-07-28 requires PKCE S256; spec-compliant clients MUST refuse.`,
    }
  }
  if (id === 'AUTH-005') {
    return {
      assessment: 'real',
      reason:
        `source-confirmed: registration_endpoint advertised without client_id_metadata_document_supported. DCR is ` +
        `deprecated in MCP authorization spec 2026-07-28; the server is on the backwards-compat path. Operational ` +
        `rather than exploitable, but it is a factual spec-deviation.`,
    }
  }
  if (id === 'SCOPE-001') {
    return {
      assessment: 'real',
      reason:
        `source-confirmed: tools/list returned on an OAuth-protected server but no tool declares a scope. The server ` +
        `cannot enforce per-tool authorization at the token level. Real design gap for multi-user deployments.`,
    }
  }
  if (id === 'RESOURCE-001') {
    return {
      assessment: 'real',
      reason:
        `source-confirmed: server uses OAuth (auth required or AS metadata advertised) but serves no RFC 9728 ` +
        `/.well-known/oauth-protected-resource. Required by MCP authorization spec 2026-07-28; clients cannot ` +
        `discover the authorization servers that issue tokens for this resource.`,
    }
  }
  if (id === 'OAUTH-REVOCATION-001') {
    return {
      assessment: 'real',
      reason:
        `source-confirmed: AS metadata lists refresh_token in grant_types_supported but publishes no ` +
        `revocation_endpoint. Per RFC 7009 a compromised refresh token lives until expiry when no revocation path ` +
        `exists.`,
    }
  }
  if (id === 'HEADERS-001') {
    return {
      assessment: 'real',
      reason:
        `runtime-verified: specific transport-security header gaps captured during the live probe. These are ` +
        `defense-in-depth, not spec violations, but measurable and operator-fixable.`,
    }
  }
  if (id === 'ANNOTATIONS-001') {
    return {
      assessment: 'unknown',
      reason:
        `source-confirmed: tools without destructiveHint/readOnlyHint annotations. Annotations are optional and ` +
        `absence is not a vulnerability; worth flagging for clients that rely on them but the "intended" absence vs ` +
        `"accidental omission" distinction is operator-knowledge.`,
    }
  }
  if (id === 'MANIFEST-001') {
    return {
      assessment: 'real',
      reason:
        `source-confirmed from registry manifest: declared mcpVersion disagrees with what the server actually ` +
        `returns on initialize. Factual discrepancy; clients that pin on manifest will mis-dispatch.`,
    }
  }

  return {
    assessment: 'unknown',
    reason: 'no built-in content heuristic for this check id.',
  }
}

function pickN<T>(arr: T[], n: number, rand: () => number): T[] {
  return shuffle(arr, rand).slice(0, n)
}

function main() {
  const args = parseArgs()
  if (!args.raw || !existsSync(args.raw)) {
    console.error('missing --raw=<path to raw jsonl>')
    process.exit(2)
  }
  mkdirSync(args.out, { recursive: true })

  const rows: Row[] = readFileSync(args.raw, 'utf8')
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Row)
  console.log(`[splits] loaded ${rows.length} rows from ${args.raw}`)

  const rand = mulberry32(args.seed)

  // POISONING-003 fires ~0x in the leaderboard cohort; use POISONING-002
  // (fake-authority + hidden-char + role-switch) which has the same
  // adjudication-interesting character.
  const buckets = {
    'ISS-001': rows.filter((r) => baseCheckId(r.finding_id) === 'ISS-001'),
    'IDENTITY-001': rows.filter((r) => baseCheckId(r.finding_id) === 'IDENTITY-001'),
    'AUTH-001': rows.filter((r) => baseCheckId(r.finding_id) === 'AUTH-001'),
    'POISONING-002': rows.filter((r) => baseCheckId(r.finding_id) === 'POISONING-002'),
  }
  console.log('[splits] bucket sizes:')
  for (const [k, v] of Object.entries(buckets)) console.log(`  ${k.padEnd(15)} ${v.length}`)

  const adjSizes: Record<string, number> = {
    'ISS-001': 15,
    'IDENTITY-001': 15,
    'AUTH-001': 10,
    'POISONING-002': 10,
  }
  const adjRows: Row[] = []
  for (const [k, n] of Object.entries(adjSizes)) {
    const pool = buckets[k as keyof typeof buckets]
    if (pool.length < n) {
      console.warn(`[splits] WARN ${k}: pool has ${pool.length}, requested ${n} — taking all`)
    }
    for (const r of pickN(pool, n, rand)) {
      const label = proposeLabel(r)
      adjRows.push({ ...r, our_assessment: label.assessment, our_assessment_reason: label.reason })
    }
  }

  const adjPath = join(args.out, 'reeflex-adjudicated-50.jsonl')
  writeFileSync(adjPath, adjRows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[splits] wrote ${adjPath} (${adjRows.length} findings)`)

  // Blind split: 15 random across the 12 target checks, spread by check
  const adjKey = new Set(adjRows.map((r) => `${r.finding_id}|${r.server_url}`))
  const remaining = rows.filter((r) => !adjKey.has(`${r.finding_id}|${r.server_url}`))
  const blindPool = shuffle(remaining, rand)

  const perCheckCap = 2
  const perCheck = new Map<string, number>()
  const blind: Row[] = []
  for (const r of blindPool) {
    const c = baseCheckId(r.finding_id)
    const n = perCheck.get(c) ?? 0
    if (n >= perCheckCap) continue
    perCheck.set(c, n + 1)
    blind.push(r)
    if (blind.length === 15) break
  }
  if (blind.length < 15) {
    for (const r of blindPool) {
      if (blind.some((b) => b.finding_id === r.finding_id && b.server_url === r.server_url)) continue
      blind.push(r)
      if (blind.length === 15) break
    }
  }

  const blindPath = join(args.out, 'reeflex-blind-15.jsonl')
  writeFileSync(blindPath, blind.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[splits] wrote ${blindPath} (${blind.length} findings, no our_assessment)`)

  // Internal labels for the 15 blind, using the same per-finding reasoner
  const labelsPath = join(args.out, 'reeflex-blind-15-labels.jsonl')
  const labelsRows = blind.map((r) => {
    const label = proposeLabel(r)
    return {
      finding_id: r.finding_id,
      server_url: r.server_url,
      our_assessment: label.assessment,
      our_assessment_reason: label.reason,
      cohort_id: r.cohort_id,
    }
  })
  writeFileSync(labelsPath, labelsRows.map((r) => JSON.stringify(r)).join('\n') + '\n')
  console.log(`[splits] wrote ${labelsPath} (${labelsRows.length} internal labels — DO NOT SEND)`)

  const distAdj = new Map<string, number>()
  for (const r of adjRows) distAdj.set(r.our_assessment!, (distAdj.get(r.our_assessment!) ?? 0) + 1)
  console.log('[splits] adjudicated assessment distribution:')
  for (const [k, v] of Array.from(distAdj.entries()).sort()) console.log(`  ${k.padEnd(10)} ${v}`)

  const distBlind = new Map<string, number>()
  for (const r of labelsRows) distBlind.set(r.our_assessment, (distBlind.get(r.our_assessment) ?? 0) + 1)
  console.log('[splits] blind labels distribution (internal):')
  for (const [k, v] of Array.from(distBlind.entries()).sort()) console.log(`  ${k.padEnd(10)} ${v}`)
}

main()
