import type { Check, CheckOutput, DependencyManifest } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SRC-DEP-001',
  category: 'Vulnerability',
  primarySource: 'NVD CVE-2026-52869 (Python SDK) + CVE-2026-25536 (TypeScript SDK) + manifest-level version matching',
  confidence: 'HIGH',
  published: true,
} as const

/**
 * SRC-DEP-001: repository pins an MCP SDK in a known-vulnerable
 * version range.
 *
 * Only fires on `kind: 'directory'` targets — the hosted repo-scan.
 * Reads probe.directory.dependencyManifests, which the probe parses
 * from package.json, pyproject.toml, requirements*.txt.
 *
 * Distinct from SDK-CVE-001:
 *   SDK-CVE-001 fingerprints a RUNNING server via response headers +
 *     initialize `serverInfo`. It only fires when the server actually
 *     leaks its SDK version.
 *   SRC-DEP-001 reads the DECLARED dependency in the repository.
 *     Confidence is higher (the manifest is the source of truth) and
 *     the finding fires even on servers that strip their SDK banner.
 *
 * Severity follows the underlying CVE (high for the two known MCP SDK
 * session-handling CVEs today).
 */
export const srcDep001: Check = {
  id: 'SRC-DEP-001',
  severity: 'high',
  title: 'Repository pins an MCP SDK in a known-vulnerable version range',
  run: (snapshot): CheckOutput[] => {
    if (snapshot.kind !== 'directory') return []
    const manifests = snapshot.directory?.dependencyManifests ?? []
    if (manifests.length === 0) return []

    const findings: CheckOutput[] = []
    for (const manifest of manifests) {
      for (const dep of manifest.deps) {
        for (const rule of VULNERABLE_RULES) {
          if (rule.match(manifest, dep)) {
            findings.push({
              id: 'SRC-DEP-001',
              severity: rule.severity,
              confidence: 'high',
              title: `${dep.name} ${dep.versionSpec} in ${manifest.path} is in a known-vulnerable range (${rule.cveId})`,
              evidence: `Manifest ${manifest.path} declares \`${dep.name}: ${dep.versionSpec}\`. ${rule.detail}`,
              fix: rule.fix,
              docsUrl: 'https://patchbay-mcp.dev/docs/src-dep-001',
            })
          }
        }
      }
    }
    return findings
  },
}

interface Rule {
  cveId: string
  severity: CheckOutput['severity']
  detail: string
  fix: string
  match: (manifest: DependencyManifest, dep: DependencyManifest['deps'][number]) => boolean
}

const VULNERABLE_RULES: Rule[] = [
  {
    cveId: 'CVE-2026-52869',
    severity: 'high',
    detail: 'Pre-1.27.2 streamable-HTTP transport in mcp.server routes requests by session-ID alone without binding the session to the authenticated principal. An attacker with their own valid auth and knowledge of another session-ID can inject arbitrary JSON-RPC calls.',
    fix: 'Upgrade `mcp` on PyPI to >= 1.27.2.',
    match: (manifest, dep) => {
      if (manifest.kind === 'npm') return false
      if (dep.name.toLowerCase() !== 'mcp') return false
      return pythonSpecCoversVulnerable(dep.versionSpec, (major, minor, patch) =>
        major === 1 && (minor < 27 || (minor === 27 && patch < 2)),
      )
    },
  },
  {
    cveId: 'CVE-2026-25536',
    severity: 'high',
    detail: 'In 1.10.0 through 1.25.3 a single McpServer instance wrapping one StreamableHTTPServerTransport that is reused across clients can route responses meant for one client to another.',
    fix: 'Upgrade `@modelcontextprotocol/sdk` to >= 1.25.4 and verify you instantiate a fresh transport per client session.',
    match: (manifest, dep) => {
      if (manifest.kind !== 'npm') return false
      if (dep.name !== '@modelcontextprotocol/sdk') return false
      return npmSpecCoversVulnerable(dep.versionSpec, (major, minor, patch) =>
        major === 1 && minor >= 10 && (minor < 25 || (minor === 25 && patch <= 3)),
      )
    },
  },
]

/**
 * Pessimistically true if the npm version range could resolve to a
 * version satisfying `vuln(major, minor, patch)`. Handles the common
 * shapes: exact `1.11.0`, caret `^1.11.0`, tilde `~1.11.0`, open
 * bound `>=1.10.0 <1.26`, and `*`/`latest`. A spec we can't parse is
 * treated as potentially vulnerable so the check surfaces for review
 * rather than silently skipping.
 */
function npmSpecCoversVulnerable(spec: string, vuln: VersionPred): boolean {
  const s = spec.trim().toLowerCase()
  if (!s) return true
  if (s === '*' || s === 'latest' || s === 'x') return true

  const exact = parseVersion(s.replace(/^[=v]/, ''))
  if (exact) return vuln(exact[0], exact[1], exact[2])

  const caret = s.match(/^\^v?(\d+)\.(\d+)\.(\d+)/)
  if (caret) {
    const [, maj, min, pat] = caret.map(Number) as [number, number, number, number]
    for (let minor = min; minor < min + 50; minor++) {
      for (let patch = minor === min ? pat : 0; patch < 100; patch++) {
        if (vuln(maj, minor, patch)) return true
      }
    }
    return false
  }

  const tilde = s.match(/^~v?(\d+)\.(\d+)\.(\d+)/)
  if (tilde) {
    const [, maj, min, pat] = tilde.map(Number) as [number, number, number, number]
    for (let patch = pat; patch < 100; patch++) {
      if (vuln(maj, min, patch)) return true
    }
    return false
  }

  const gte = s.match(/>=\s*v?(\d+)\.(\d+)\.(\d+)/)
  const lt = s.match(/<\s*v?(\d+)\.(\d+)(?:\.(\d+))?/)
  if (gte) {
    const [, maj, min, pat] = gte.map(Number) as [number, number, number, number]
    const upper = lt
      ? ([Number(lt[1]), Number(lt[2]), lt[3] ? Number(lt[3]) : 0] as [number, number, number])
      : ([maj + 10, 0, 0] as [number, number, number])
    for (let minor = min; minor <= upper[1] + 50 && minor < min + 50; minor++) {
      for (let patch = (minor === min ? pat : 0); patch < 100; patch++) {
        if (minor === upper[1] && patch >= upper[2] && upper[0] === maj) break
        if (vuln(maj, minor, patch)) return true
      }
    }
    return false
  }

  return true
}

/**
 * Same intent for PEP-440 shapes. Handles exact `==1.27.0`, open
 * bounds `>=1.27.0,<2.0`, and poetry-style `^1.27.0` / `~=1.27.0`.
 * An unparseable spec is treated as potentially vulnerable.
 */
function pythonSpecCoversVulnerable(spec: string, vuln: VersionPred): boolean {
  const s = spec.trim()
  if (!s) return true

  const parts = s.split(',').map((p) => p.trim())
  let lowerMaj = 0, lowerMin = 0, lowerPat = 0
  let upperMaj = 99, upperMin = 99, upperPat = 99
  for (const p of parts) {
    const eq = p.match(/^==\s*(\d+)\.(\d+)\.(\d+)/)
    if (eq) {
      const v = [Number(eq[1]), Number(eq[2]), Number(eq[3])] as [number, number, number]
      return vuln(v[0], v[1], v[2])
    }
    const caret = p.match(/^\^(\d+)\.(\d+)\.(\d+)/)
    if (caret) {
      lowerMaj = Number(caret[1]); lowerMin = Number(caret[2]); lowerPat = Number(caret[3])
      upperMaj = lowerMaj; upperMin = 99; upperPat = 99
      continue
    }
    const tildeEq = p.match(/^~=\s*(\d+)\.(\d+)\.(\d+)/)
    if (tildeEq) {
      lowerMaj = Number(tildeEq[1]); lowerMin = Number(tildeEq[2]); lowerPat = Number(tildeEq[3])
      upperMaj = lowerMaj; upperMin = lowerMin; upperPat = 99
      continue
    }
    const gte = p.match(/^>=\s*(\d+)\.(\d+)(?:\.(\d+))?/)
    if (gte) {
      lowerMaj = Number(gte[1]); lowerMin = Number(gte[2]); lowerPat = gte[3] ? Number(gte[3]) : 0
      continue
    }
    const lt = p.match(/^<\s*(\d+)\.(\d+)(?:\.(\d+))?/)
    if (lt) {
      upperMaj = Number(lt[1]); upperMin = Number(lt[2]); upperPat = lt[3] ? Number(lt[3]) : 0
      continue
    }
  }

  for (let maj = lowerMaj; maj <= upperMaj; maj++) {
    const minStart = maj === lowerMaj ? lowerMin : 0
    const minEnd = maj === upperMaj ? upperMin : 99
    for (let minor = minStart; minor <= minEnd && minor < minStart + 60; minor++) {
      const patStart = (maj === lowerMaj && minor === lowerMin) ? lowerPat : 0
      const patEnd = (maj === upperMaj && minor === upperMin) ? Math.max(0, upperPat - 1) : 99
      for (let patch = patStart; patch <= patEnd && patch < patStart + 100; patch++) {
        if (vuln(maj, minor, patch)) return true
      }
    }
  }
  return false
}

type VersionPred = (major: number, minor: number, patch: number) => boolean

function parseVersion(s: string): [number, number, number] | null {
  const m = s.match(/^(\d+)\.(\d+)\.(\d+)/)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}
