import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { auditTarget } from '@patchbay-nebius/audit-core'
import { findVulnerable, parsePackageLock, parseRequirements, type Dependency } from './deps'
import { scanPatterns } from './patterns'
import type { TarFile } from './untar'

/**
 * Turns the files of a repository into findings. Three sources:
 *
 *   secret      the open-source scanner's own directory checks (SECRET-*, SCOPE-*)
 *   dependency  pinned versions looked up at osv.dev (DEP-001)
 *   code        line patterns that deserve a human look (CODE-*)
 *
 * Nothing from the repository is executed, installed or built. The files
 * are written to a private temp directory only because the scanner reads
 * from disk, and that directory is removed before this function returns.
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'

export interface RepoFinding {
  /** Stable across scans: what makes two findings "the same one". */
  key: string
  id: string
  kind: 'secret' | 'dependency' | 'code'
  severity: Severity
  title: string
  path?: string
  line?: number
  evidence: string
  fix: string
  docsUrl?: string
  /** True when this is a pattern match a person should confirm. */
  needsReview: boolean
}

export interface RepoStats {
  filesInRepo: number
  filesRead: number
  truncated: boolean
  dependencies: number
  /** ok = looked up · none = no supported lockfile · failed = osv.dev could not be reached */
  dependencyCheck: 'ok' | 'none' | 'failed'
  dependencyFiles: string[]
}

const SOURCE_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.py', '.json', '.yaml', '.yml', '.env'])
const SKIP_DIR = /(^|\/)(node_modules|dist|build|out|vendor|coverage|\.next|\.turbo|\.venv|venv|__pycache__|\.git)(\/|$)/
const MAX_TEXT_BYTES = 512 * 1024
const SEV_ORDER: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3, info: 4 }

const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const isLock = (p: string) => baseName(p) === 'package-lock.json'
const isRequirements = (p: string) => /^requirements[\w.-]*\.txt$/i.test(baseName(p))

/** Which files of the archive we read at all. */
export function wanted(path: string): boolean {
  if (SKIP_DIR.test(path)) return false
  const name = baseName(path)
  if (isLock(path) || isRequirements(path) || name.startsWith('.env')) return true
  const dot = name.lastIndexOf('.')
  return dot >= 0 && SOURCE_EXT.has(name.slice(dot).toLowerCase())
}

export async function analyze(files: TarFile[], archive: { seen: number; truncated: boolean }): Promise<{ findings: RepoFinding[]; stats: RepoStats }> {
  const findings: RepoFinding[] = []

  // 1 · dependencies
  const deps: Dependency[] = []
  const dependencyFiles: string[] = []
  for (const f of files) {
    if (isLock(f.path)) deps.push(...parsePackageLock(f.data.toString('utf8'), f.path))
    else if (isRequirements(f.path)) deps.push(...parseRequirements(f.data.toString('utf8'), f.path))
    else continue
    dependencyFiles.push(f.path)
  }
  let dependencyCheck: RepoStats['dependencyCheck'] = dependencyFiles.length ? 'ok' : 'none'
  if (deps.length) {
    try {
      const { vulnerable } = await findVulnerable(deps)
      for (const d of vulnerable) {
        const worst = [...d.vulnerabilities].sort((a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9))[0]!
        const fixed = d.vulnerabilities.map((v) => v.fixed).filter((v): v is string => Boolean(v))
        findings.push({
          key: `DEP-001|${d.ecosystem}|${d.name}|${d.version}`,
          id: 'DEP-001',
          kind: 'dependency',
          severity: worst.severity,
          title: `${d.name} ${d.version} has ${d.vulnerabilities.length === 1 ? 'a published vulnerability' : `${d.vulnerabilities.length} published vulnerabilities`}`,
          path: d.file,
          evidence: d.vulnerabilities.slice(0, 5).map((v) => `${v.id}: ${v.summary}`).join('\n') + (d.vulnerabilities.length > 5 ? `\n…and ${d.vulnerabilities.length - 5} more` : ''),
          fix: fixed.length
            ? `Upgrade ${d.name}. The advisories name these fixed versions: ${[...new Set(fixed)].slice(0, 4).join(', ')}.`
            : `Upgrade ${d.name} to a version the advisories no longer list as affected.`,
          docsUrl: `https://osv.dev/vulnerability/${worst.id}`,
          needsReview: false,
        })
      }
    } catch (e) {
      console.error('dependency check failed:', (e as Error).message)
      dependencyCheck = 'failed'
    }
  }

  // 2 · code patterns
  const texts = files
    .filter((f) => f.data.length <= MAX_TEXT_BYTES && !isLock(f.path))
    .map((f) => ({ path: f.path, text: f.data.toString('utf8') }))
  for (const h of scanPatterns(texts)) {
    findings.push({
      key: `${h.rule.id}|${h.path}|${h.text}`,
      id: h.rule.id,
      kind: 'code',
      severity: h.rule.severity,
      title: h.rule.title,
      path: h.path,
      line: h.line,
      evidence: h.text,
      fix: h.rule.fix,
      needsReview: true,
    })
  }

  // 3 · the scanner's own directory checks (secrets, scope manifest)
  const dir = await mkdtemp(join(tmpdir(), 'patchbay-repo-'))
  try {
    const root = resolve(dir)
    for (const f of files) {
      if (f.data.length > MAX_TEXT_BYTES) continue
      const target = resolve(root, f.path)
      // Paths were sanitised when the archive was read; this is the second lock.
      if (!target.startsWith(root + sep)) continue
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, f.data)
    }
    const report = await auditTarget(root)
    for (const f of report.findings) {
      const at = /\bin (.+):(\d+)$/.exec(f.title)
      findings.push({
        key: `${f.id}|${at ? `${at[1]}|${f.evidence}` : ''}`,
        id: f.id,
        kind: 'secret',
        severity: f.severity,
        title: at ? f.title.slice(0, at.index).trim() : f.title,
        path: at?.[1],
        line: at ? Number(at[2]) : undefined,
        evidence: f.evidence.split(root).join('').slice(0, 600),
        // The short fix text; the scanner's long remediation refers to its own repository.
        fix: f.fix || f.remediation,
        docsUrl: f.docsUrl,
        needsReview: f.verification === 'potential-fp',
      })
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }

  findings.sort((a, b) => (SEV_ORDER[a.severity] ?? 9) - (SEV_ORDER[b.severity] ?? 9) || a.id.localeCompare(b.id) || (a.path ?? '').localeCompare(b.path ?? ''))
  return {
    findings,
    stats: {
      filesInRepo: archive.seen,
      filesRead: files.length,
      truncated: archive.truncated,
      dependencies: deps.length,
      dependencyCheck,
      dependencyFiles,
    },
  }
}

export interface RepoDiff {
  newFindings: RepoFinding[]
  fixed: RepoFinding[]
  /** New findings of medium or above: what an alert is sent for. */
  worse: boolean
}

/**
 * `compareDependencies` is false when the dependency lookup did not run in
 * one of the two scans: then a missing advisory is not a fix and a present
 * one is not news, so dependency findings are left out of the comparison.
 */
export function diffRepo(before: RepoFinding[], after: RepoFinding[], compareDependencies = true): RepoDiff {
  const counts = (f: RepoFinding) => compareDependencies || f.kind !== 'dependency'
  const beforeKeys = new Set(before.map((f) => f.key))
  const afterKeys = new Set(after.map((f) => f.key))
  const newFindings = after.filter((f) => counts(f) && !beforeKeys.has(f.key))
  return {
    newFindings,
    fixed: before.filter((f) => counts(f) && !afterKeys.has(f.key)),
    worse: newFindings.some((f) => f.severity === 'critical' || f.severity === 'high' || f.severity === 'medium'),
  }
}
