/**
 * Dependencies with published vulnerabilities.
 *
 * We read the versions a repository pins (never install anything) and ask
 * OSV (osv.dev, the open vulnerability database run by Google that also
 * carries GitHub's advisories) which of them are affected. The verdict is
 * OSV's, not ours.
 *
 * Supported: package-lock.json (npm, lockfile v1–v3) and requirements.txt
 * lines pinned with `==`. Development-only npm packages are left out.
 */

export interface Dependency {
  ecosystem: 'npm' | 'PyPI'
  name: string
  version: string
  /** The file that pins it. */
  file: string
}

export function parsePackageLock(text: string, file: string): Dependency[] {
  let lock: { packages?: Record<string, { version?: string; dev?: boolean; link?: boolean }>; dependencies?: Record<string, LockV1> }
  try {
    lock = JSON.parse(text)
  } catch {
    return []
  }
  const out = new Map<string, Dependency>()
  const add = (name: string, version: string | undefined) => {
    if (name && version && /^\d/.test(version)) out.set(`${name}@${version}`, { ecosystem: 'npm', name, version, file })
  }
  if (lock.packages && typeof lock.packages === 'object') {
    for (const [key, pkg] of Object.entries(lock.packages)) {
      if (!key || !pkg || pkg.dev || pkg.link) continue
      const at = key.lastIndexOf('node_modules/')
      if (at < 0) continue
      add(key.slice(at + 'node_modules/'.length), pkg.version)
    }
  } else if (lock.dependencies) {
    const walk = (deps: Record<string, LockV1>) => {
      for (const [name, dep] of Object.entries(deps)) {
        if (!dep || dep.dev) continue
        add(name, dep.version)
        if (dep.dependencies) walk(dep.dependencies)
      }
    }
    walk(lock.dependencies)
  }
  return [...out.values()]
}
interface LockV1 {
  version?: string
  dev?: boolean
  dependencies?: Record<string, LockV1>
}

export function parseRequirements(text: string, file: string): Dependency[] {
  const out: Dependency[] = []
  for (const raw of text.split('\n')) {
    const line = raw.split('#')[0]!.split(';')[0]!.trim()
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*==\s*([A-Za-z0-9][A-Za-z0-9.!+_-]*)$/.exec(line)
    if (m) out.push({ ecosystem: 'PyPI', name: m[1]!.toLowerCase().replace(/[._]+/g, '-'), version: m[2]!, file })
  }
  return out
}

export interface Vulnerability {
  id: string
  summary: string
  /** critical | high | medium | low, from the advisory when it states one. */
  severity: 'critical' | 'high' | 'medium' | 'low'
  /** First fixed version for this package, when the advisory names one. */
  fixed: string | null
}

export interface VulnerableDependency extends Dependency {
  vulnerabilities: Vulnerability[]
}

const MAX_DEPENDENCIES = 3000
const MAX_DETAILS = 60

function osvBase(): string {
  return (process.env.OSV_API_URL || 'https://api.osv.dev').replace(/\/$/, '')
}

interface OsvVuln {
  id: string
  summary?: string
  details?: string
  database_specific?: { severity?: string }
  affected?: Array<{ package?: { name?: string; ecosystem?: string }; ranges?: Array<{ events?: Array<{ fixed?: string }> }> }>
}

const SEVERITY: Record<string, Vulnerability['severity']> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }

export function toVulnerability(v: OsvVuln, dep: Dependency): Vulnerability {
  const norm = (n: string) => (dep.ecosystem === 'PyPI' ? n.toLowerCase().replace(/[._]+/g, '-') : n)
  const mine = (v.affected ?? []).filter((a) => a.package?.ecosystem === dep.ecosystem && norm(a.package?.name ?? '') === dep.name)
  const fixed = mine.flatMap((a) => a.ranges ?? []).flatMap((r) => r.events ?? []).map((e) => e.fixed).filter((f): f is string => Boolean(f))
  return {
    id: v.id,
    summary: (v.summary || v.details || 'No summary published.').split('\n')[0]!.slice(0, 240),
    // An advisory without a stated severity is treated as medium, not ignored.
    severity: SEVERITY[(v.database_specific?.severity ?? '').toUpperCase()] ?? 'medium',
    fixed: fixed[0] ?? null,
  }
}

/**
 * Asks OSV about every dependency. Throws when OSV cannot be reached, so the
 * caller can say "dependency check did not run" instead of "no problems".
 */
export async function findVulnerable(deps: Dependency[]): Promise<{ vulnerable: VulnerableDependency[]; checked: number }> {
  const list = deps.slice(0, MAX_DEPENDENCIES)
  const hits: Array<{ dep: Dependency; ids: string[] }> = []
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500)
    const res = await fetch(`${osvBase()}/v1/querybatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ queries: chunk.map((d) => ({ package: { ecosystem: d.ecosystem, name: d.name }, version: d.version })) }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) throw new Error(`osv.dev answered ${res.status}`)
    const body = (await res.json()) as { results?: Array<{ vulns?: Array<{ id: string }> }> }
    chunk.forEach((dep, j) => {
      const ids = (body.results?.[j]?.vulns ?? []).map((v) => v.id)
      if (ids.length) hits.push({ dep, ids })
    })
  }

  const details = new Map<string, OsvVuln>()
  for (const id of [...new Set(hits.flatMap((h) => h.ids))].slice(0, MAX_DETAILS)) {
    const res = await fetch(`${osvBase()}/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(10_000) })
    if (res.ok) details.set(id, (await res.json()) as OsvVuln)
  }
  return {
    checked: list.length,
    vulnerable: hits.map(({ dep, ids }) => ({
      ...dep,
      vulnerabilities: ids.map((id) => (details.has(id) ? toVulnerability(details.get(id)!, dep) : { id, summary: 'See the advisory.', severity: 'medium' as const, fixed: null })),
    })),
  }
}
