import type { Check, CheckOutput, TargetSnapshot } from '../types'
import { RESERVED_BRANDS, type ReservedBrand } from '../data/reserved-brands'

/**
 * IMPERSONATION-002: an MCP server's self-reported `serverInfo.name`
 * (from initialize) claims a reserved brand it does not own.
 *
 * This replaces the retired `/leaderboard/impersonation` surface, which
 * used edit-distance against a brand list and had two FP classes we
 * could not shake:
 *
 *   - "openaq" (open-air-quality data) matched "openai" at Levenshtein 1
 *   - "com.hasdata/shopify" (legit third-party wrapper) matched "shopify"
 *
 * The strict rule used here is namespace-ownership:
 *
 *   1. Tokenise `serverInfo.name` on non-alphanumerics and match each
 *      token EXACTLY (case-insensitive) against a reserved brand or
 *      alias. No edit distance, no substring, no stemming. "openaq" is
 *      not "openai".
 *   2. AT LEAST ONE of these must hold about the surrounding name:
 *      a) the trimmed name equals the brand exactly (e.g. "OpenAI",
 *         "Slack", "GitHub") — that is the strongest claim short of a
 *         domain, and
 *      b) the name carries an official claim nearby: "official",
 *         "verified", "by {brand}", "{brand} inc", "{brand} corp".
 *      Rationale: a legitimate third-party wrapper will say
 *      "Shopify wrapper" or "Unofficial GitHub tools", never "Official
 *      Shopify MCP". (If a wrapper author does write "Official", the
 *      finding is correct — they are misrepresenting themselves.)
 *   3. The server's host is NOT any of the brand's `apexDomains` or a
 *      subdomain thereof. A server on openai.com claiming "Official
 *      OpenAI" is not impersonating; it IS OpenAI.
 *
 * Severity: high. Brand squatting is the first step in a social-
 * engineering chain against an LLM operator who adds the server to a
 * registry. OWASP MCP Top 10 MCP07 (Insufficient Authentication /
 * identity) — the server asserts an identity it has no claim to.
 *
 * Confidence: high when (1) + (2a) hold or (1) + (2b) hold. There is
 * no FP downgrade — the strict rule is designed so a hit is a hit.
 */

const OFFICIAL_RE = /\b(?:official|officially|verified|authentic)\b/i
const DECORATOR_RE = /\b(?:mcp|server|tools?|connector|integration|api|service)\b/gi
const TOKEN_RE = /[a-z0-9]+/gi

interface BrandMatch {
  brand: ReservedBrand
  matchedToken: string
  claim: 'exact-name' | 'official' | 'by-claim'
}

function tokenize(s: string): string[] {
  return s.toLowerCase().match(TOKEN_RE) ?? []
}

function hostIsOwned(host: string, apexDomains: string[]): boolean {
  const h = host.toLowerCase()
  for (const apex of apexDomains) {
    if (h === apex) return true
    if (h.endsWith('.' + apex)) return true
  }
  return false
}

function stripDecorators(name: string): string {
  // "OpenAI Official MCP Server" -> "openai official"
  // "Shopify Tools" -> "shopify"
  return name.toLowerCase().replace(DECORATOR_RE, ' ').replace(/\s+/g, ' ').trim()
}

function hostOf(target: string): string | null {
  try {
    return new URL(target).hostname.toLowerCase()
  } catch {
    return null
  }
}

function findBrandMatch(name: string): BrandMatch | null {
  const tokens = new Set(tokenize(name))
  if (tokens.size === 0) return null

  for (const brand of RESERVED_BRANDS) {
    const brandTokens = [brand.name, ...(brand.aliases ?? [])]
    let matchedToken: string | null = null
    for (const t of brandTokens) {
      if (tokens.has(t)) {
        matchedToken = t
        break
      }
    }
    if (!matchedToken) continue

    // Strongest: name is exactly the brand (after decorators dropped)
    const stripped = stripDecorators(name)
    const strippedTokens = stripped.split(/\s+/).filter(Boolean)
    if (strippedTokens.length === 1 && strippedTokens[0] === matchedToken) {
      return { brand, matchedToken, claim: 'exact-name' }
    }

    // Next: name says "official", "verified" alongside the brand
    if (OFFICIAL_RE.test(name)) {
      return { brand, matchedToken, claim: 'official' }
    }

    // "by Shopify", "by OpenAI" — verbatim ownership claim
    const byClaim = new RegExp(`\\bby\\s+${matchedToken}\\b`, 'i')
    if (byClaim.test(name)) {
      return { brand, matchedToken, claim: 'by-claim' }
    }

    // Token present but no ownership claim: NOT a finding.
    // "Shopify tools (community)" has the token but no claim; let it pass.
  }
  return null
}

function evidenceLine(match: BrandMatch, serverInfoName: string, host: string): string {
  const owned = match.brand.apexDomains.join(', ')
  const reason =
    match.claim === 'exact-name'
      ? `name is exactly '${match.matchedToken}'`
      : match.claim === 'official'
        ? `name claims 'official' / 'verified' alongside '${match.matchedToken}'`
        : `name says 'by ${match.matchedToken}'`
  return (
    `serverInfo.name = ${JSON.stringify(serverInfoName)} on host ${host}. ` +
    `Reserved brand '${match.brand.name}' is owned by [${owned}]; host is not one of these. ` +
    `Trigger: ${reason}.`
  )
}

function runImpersonation002(target: TargetSnapshot): CheckOutput[] {
  if (target.kind !== 'remote-url') return []
  const probe = target.remote
  if (!probe) return []
  const serverInfoName = probe.serverIdentification?.serverInfoName
  if (!serverInfoName || typeof serverInfoName !== 'string') return []
  const trimmed = serverInfoName.trim()
  if (!trimmed) return []

  const host = hostOf(target.target)
  if (!host) return []

  const match = findBrandMatch(trimmed)
  if (!match) return []
  if (hostIsOwned(host, match.brand.apexDomains)) return []

  return [
    {
      id: 'IMPERSONATION-002',
      severity: 'high',
      confidence: 'high',
      title: `Server claims reserved brand '${match.brand.name}' it does not own`,
      evidence: evidenceLine(match, trimmed, host),
      fix:
        `Rename the server so it does not pass itself off as ${match.brand.name}. ` +
        `A legitimate third-party wrapper is fine — call it "${match.matchedToken} wrapper" or ` +
        `"Unofficial ${match.matchedToken} tools" instead of "Official ${match.matchedToken}" or just "${match.matchedToken}". ` +
        `If the server really IS run by ${match.brand.name}, host it under one of [${match.brand.apexDomains.join(', ')}].`,
      docsUrl: 'https://patchbay-mcp.dev/audit/docs/impersonation-002',
    },
  ]
}

export const METADATA = {
  id: 'IMPERSONATION-002',
  category: 'MCP',
  primarySource: 'OWASP MCP Top 10 MCP07 (Insufficient Authentication / server identity); strict namespace-ownership, no edit distance',
  confidence: 'HIGH',
  published: true,
} as const

export const impersonation002: Check = {
  id: 'IMPERSONATION-002',
  severity: 'high',
  title: 'Server claims a reserved brand it does not own',
  run: runImpersonation002,
}

// Named exports for tests.
export { findBrandMatch, hostIsOwned, tokenize, stripDecorators }
