import semver from 'semver'
import type { Check, CheckOutput, DependencyManifest, Severity } from '../types'
import { pep440AdmitsRange, parsePep440, comparePep440 } from '../probe/pep440'

/**
 * Methodology metadata.
 */
export const METADATA = {
  id: 'SRC-DEP-001',
  category: 'Vulnerability',
  primarySource: 'NVD CVE-2026-52869 (Python SDK) + CVE-2026-25536 (TypeScript SDK) + manifest-level version matching',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

/**
 * SRC-DEP-001: repository declares an MCP SDK (or SDK-adjacent library)
 * in a known-vulnerable version range.
 *
 * Rewritten for Fable review v2:
 *   - lockfile-first: a `^1.25.2` spec with `package-lock.json` resolving
 *     to 1.32.0 is NOT flagged; what the install actually produces wins.
 *   - semver.intersects for npm (fixes `||`, hyphen-ranges, >= loop bugs)
 *   - PEP 440 for Python (fixes `~=1.28`, `===1.27.2`, pre-releases)
 *   - non-registry specs (workspace:, catalog:, file:, git+, latest, *)
 *     are aggregated into one INFO finding per repo instead of flagging
 *     N highs that users can't act on
 *   - transport reachability: stdio-only servers downgrade to medium
 *     with a note (both CVEs are streamable-HTTP session bugs)
 *
 * Severity follows the CVE and the evidence:
 *   high     lockfile-resolved to a vulnerable version, OR declared pin
 *            that admits only vulnerable versions
 *   medium   streamable-HTTP-only CVE on stdio-only server
 *   low      no lockfile, and the declared range admits vulnerable AND
 *            fixed versions: a fresh install gets the fixed one
 *   info     spec not evaluable (catalog, workspace, git URL, latest)
 *            — one finding per repo listing the manifests, not N highs
 */
export const srcDep001: Check = {
  id: 'SRC-DEP-001',
  severity: 'high',
  title: 'Repository declares an MCP SDK in a known-vulnerable version range',
  run: (snapshot): CheckOutput[] => {
    if (snapshot.kind !== 'directory') return []
    const manifests = snapshot.directory?.dependencyManifests ?? []
    if (manifests.length === 0) return []

    const transport = snapshot.directory?.transportSignals
    const streamableOnly = transport ? transport.streamableHttp || transport.sse : true
    const stdioOnly = transport ? !streamableOnly && transport.stdio : false

    // Aggregate by (CVE, package name) so one dep in dependencies /
    // devDependencies / peerDependencies doesn't produce 3 findings.
    interface PerRuleHit {
      manifestPath: string
      declaredSpec: string
      resolvedVersion?: string
      severity: Severity
    }
    const perRule = new Map<string, PerRuleHit[]>()
    const unparseableByRepo: Array<{ manifestPath: string; name: string; spec: string }> = []

    for (const manifest of manifests) {
      for (const dep of manifest.deps) {
        for (const rule of VULNERABLE_RULES) {
          if (!rule.applies(manifest, dep)) continue
          const v = rule.evaluate(manifest, dep)
          if (v === 'not-vulnerable') continue
          if (v === 'unparseable') {
            unparseableByRepo.push({ manifestPath: manifest.path, name: dep.name, spec: dep.versionSpec })
            continue
          }
          // v is { severity, resolvedVersion? }
          const key = `${rule.cveId}:${dep.name}:${manifest.path}`
          const arr = perRule.get(key) ?? []
          // Dedupe across sources (dependencies vs devDependencies) in one file.
          if (!arr.some((h) => h.declaredSpec === dep.versionSpec)) {
            arr.push({
              manifestPath: manifest.path,
              declaredSpec: dep.versionSpec,
              resolvedVersion: v.resolvedVersion,
              severity: v.severity,
            })
          }
          perRule.set(key, arr)
        }
      }
    }

    const findings: CheckOutput[] = []
    for (const [key, hits] of perRule) {
      const [cveId, name] = key.split(':')
      const rule = VULNERABLE_RULES.find((r) => r.cveId === cveId && r.name === name)
      if (!rule) continue
      let severity = hits.reduce((worst: Severity, h) => (severityOrder(h.severity) > severityOrder(worst) ? h.severity : worst), 'info' as Severity)
      // Streamable-HTTP-only CVE on stdio-only server → downgrade.
      let transportNote = ''
      if (rule.streamableHttpOnly && stdioOnly) {
        severity = downgrade(severity)
        transportNote = ' The CVE only bites over streamable-HTTP transport; this repository shows stdio-only transport signals, which reduces exploit reachability but does not eliminate it (an operator might switch transports later).'
      }
      const resolvedAny = hits.find((h) => h.resolvedVersion)
      const evidenceLines = hits
        .map((h) =>
          h.resolvedVersion
            ? `  - ${h.manifestPath}: declared \`${h.declaredSpec}\`, lockfile resolves to \`${h.resolvedVersion}\``
            : `  - ${h.manifestPath}: declared \`${h.declaredSpec}\` (no lockfile)`,
        )
        .join('\n')
      findings.push({
        id: 'SRC-DEP-001',
        severity,
        confidence: resolvedAny ? 'high' : 'medium',
        title: `${name} in known-vulnerable range (${cveId})`,
        evidence: `Repository declares \`${name}\` ${resolvedAny ? 'and the install resolves to a' : 'in a range that admits a'} version affected by ${cveId}:\n${evidenceLines}\n${rule.detail}${transportNote}`,
        fix: rule.fix,
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-dep-001',
      })
    }

    if (unparseableByRepo.length > 0) {
      const lines = unparseableByRepo
        .slice(0, 20)
        .map((u) => `  - ${u.manifestPath}: \`${u.name}: ${u.spec || '(unpinned)'}\``)
        .join('\n')
      const more = unparseableByRepo.length > 20 ? `\n  (+ ${unparseableByRepo.length - 20} more)` : ''
      findings.push({
        id: 'SRC-DEP-001',
        severity: 'info',
        confidence: 'low',
        title: `${unparseableByRepo.length} dependency spec${unparseableByRepo.length === 1 ? '' : 's'} could not be evaluated for CVE coverage`,
        evidence: `The following specs use non-registry resolvers (workspace / catalog / file / git / tarball / latest) or an empty / unparseable form, so we can't tell whether they land on a vulnerable version. Review with your lockfile:\n${lines}${more}`,
        fix: 'Pin the affected packages to a concrete version in your lockfile, or set the registry spec explicitly (e.g. `^1.26.0` instead of `catalog:`), so the audit can decide against the vulnerable range.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-dep-001',
      })
    }
    return findings
  },
}

interface EvalResult {
  severity: Severity
  resolvedVersion?: string
}

interface Rule {
  cveId: string
  name: string
  streamableHttpOnly: boolean
  detail: string
  fix: string
  applies: (m: DependencyManifest, dep: DependencyManifest['deps'][number]) => boolean
  /**
   * Returns:
   *   { severity, resolvedVersion? } — inside the vulnerable range
   *   'not-vulnerable'              — definitively not in range
   *   'unparseable'                 — can't evaluate (aggregated info)
   */
  evaluate: (m: DependencyManifest, dep: DependencyManifest['deps'][number]) => EvalResult | 'not-vulnerable' | 'unparseable'
}

const VULNERABLE_RULES: Rule[] = [
  {
    cveId: 'CVE-2026-25536',
    name: '@modelcontextprotocol/sdk',
    streamableHttpOnly: true,
    // Fix string: 1.25.4 does NOT exist in the npm registry (next patched
    // release is 1.26.0). Fable review DEP-FIX-01. Match the sdk-cve-001
    // remediation too.
    detail: 'In 1.10.0 through 1.25.3 a single McpServer instance wrapping one StreamableHTTPServerTransport that is reused across clients can route responses meant for one client to another.',
    fix: 'Upgrade `@modelcontextprotocol/sdk` to >= 1.26.0 and verify you instantiate a fresh transport per client session.',
    applies: (m, dep) => m.kind === 'npm' && dep.name === '@modelcontextprotocol/sdk',
    evaluate: (m, dep) => evalNpm(m, dep, '>=1.10.0 <=1.25.3', '>1.25.3'),
  },
  {
    cveId: 'CVE-2026-52869',
    name: 'mcp',
    streamableHttpOnly: true,
    detail: 'Pre-1.27.2 streamable-HTTP transport in mcp.server routes requests by session-ID alone without binding the session to the authenticated principal. An attacker with their own valid auth and knowledge of another session-ID can inject arbitrary JSON-RPC calls.',
    fix: 'Upgrade `mcp` on PyPI to >= 1.27.2.',
    applies: (m, dep) =>
      (m.kind === 'python-toml' || m.kind === 'python-req') &&
      dep.name.toLowerCase() === 'mcp',
    evaluate: (m, dep) => evalPy(m, dep, '0.0.0', '1.27.2'),
  },
]

function evalNpm(
  m: DependencyManifest,
  dep: DependencyManifest['deps'][number],
  vulnRange: string,
  /** Every version above the vulnerable range, i.e. the fixed ones. */
  fixedRange: string,
): EvalResult | 'not-vulnerable' | 'unparseable' {
  // Non-registry (workspace:, catalog:, file:, link:, git+, tarball,
  // latest, *) — if no lockfile can resolve it, we cannot evaluate.
  if (dep.evaluated === 'not-registry' && !m.resolvedVersions?.[dep.name]) return 'unparseable'
  const resolved = m.resolvedVersions?.[dep.name]
  if (resolved) {
    // Compare resolved version alone; the declared spec is irrelevant.
    const clean = semver.coerce(resolved)?.version ?? null
    if (!clean) return 'unparseable'
    if (semver.satisfies(clean, vulnRange, { includePrerelease: true })) {
      return { severity: 'high', resolvedVersion: resolved }
    }
    return 'not-vulnerable'
  }
  const spec = dep.versionSpec.trim()
  if (!spec) return 'unparseable'
  // semver.validRange tolerates `^`, `~`, `>=`, `<`, `||`, `-` (hyphen
  // ranges), `latest`, `*`, `x`. It does not know about `catalog:` /
  // `workspace:` — those are already flagged `evaluated: 'not-registry'`
  // by the parser and filtered out above.
  if (!semver.validRange(spec, { includePrerelease: true })) return 'unparseable'
  try {
    if (semver.intersects(spec, vulnRange, { includePrerelease: true })) {
      // No lockfile, so ask what a fresh install would get: the newest
      // version the spec allows. If the spec allows a fixed version, that
      // is the one installed: low, as a nudge to raise the floor. If it
      // allows none (an exact pin, `<1.25.0`), every install is vulnerable.
      return { severity: semver.intersects(spec, fixedRange, { includePrerelease: true }) ? 'low' : 'high' }
    }
  } catch {
    return 'unparseable'
  }
  return 'not-vulnerable'
}

function evalPy(
  m: DependencyManifest,
  dep: DependencyManifest['deps'][number],
  vulnLow: string,
  vulnHighExcl: string,
): EvalResult | 'not-vulnerable' | 'unparseable' {
  if (dep.evaluated === 'not-registry' && !m.resolvedVersions?.[dep.name.toLowerCase()] && !m.resolvedVersions?.[dep.name]) return 'unparseable'
  const resolved = m.resolvedVersions?.[dep.name.toLowerCase()] ?? m.resolvedVersions?.[dep.name]
  if (resolved) {
    const vLow = parsePep440(vulnLow)
    const vHigh = parsePep440(vulnHighExcl)
    const vRes = parsePep440(resolved)
    if (vLow && vHigh && vRes) {
      if (comparePep440(vRes, vLow) >= 0 && comparePep440(vRes, vHigh) < 0) {
        return { severity: 'high', resolvedVersion: resolved }
      }
      return 'not-vulnerable'
    }
    return 'unparseable'
  }
  const spec = dep.versionSpec.trim()
  const result = pep440AdmitsRange(spec, vulnLow, vulnHighExcl)
  if (result === 'yes') {
    // Same rule as npm: only-vulnerable → high, also-admits-fixed → low.
    const fixed = pep440AdmitsRange(spec, vulnHighExcl, '999999')
    return { severity: fixed === 'no' ? 'high' : fixed === 'yes' ? 'low' : 'medium' }
  }
  if (result === 'no') return 'not-vulnerable'
  return 'unparseable'
}

function severityOrder(s: Severity): number {
  return { critical: 5, high: 4, medium: 3, low: 2, info: 1 }[s]
}

function downgrade(s: Severity): Severity {
  return { critical: 'high', high: 'medium', medium: 'low', low: 'info', info: 'info' }[s] as Severity
}
