import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { join, dirname, posix } from 'node:path'
import type { DirectoryProbe } from '../types'

/**
 * Supply-chain hygiene scan: did a commit bump a dependency manifest
 * without updating the matching lockfile in the SAME commit?
 *
 * When yes, the resolved version on the developer's machine, CI
 * runners and production can diverge — a dependency bump has reached
 * prod without a lockfile diff in review. This is a common path to
 * a silent transitive-dependency change (OWASP MCP04, "Software
 * Supply Chain Attacks & Dependency Tampering", near-miss class).
 *
 * The probe is passive: `git log` + `git show --name-status --format=`
 * using execFileSync with -C <root>; no shell, no network.
 *
 *   detects (`manifestDriftHits`):
 *     package.json         changed without package-lock.json / pnpm-lock.yaml / yarn.lock / bun.lock in the same commit
 *     pyproject.toml       changed without poetry.lock / uv.lock / pdm.lock
 *     requirements*.txt    changed without constraints.txt
 *
 *   also detects (`manifestLockfileMissing`):
 *     a manifest exists in HEAD but the repo has no lockfile for its
 *     ecosystem at all — reported once per ecosystem at low severity.
 */
export interface GitDriftProbeOptions {
  maxCommits?: number
  maxHits?: number
  gitTimeoutMs?: number
}

export type GitDriftProbeResult = Pick<DirectoryProbe, 'manifestDriftHits' | 'manifestLockfileMissing'>

const NPM_MANIFEST_RE = /(^|\/)package\.json$/
const NPM_LOCK_RE = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock)$/
const PY_TOML_RE = /(^|\/)pyproject\.toml$/
const PY_TOML_LOCK_RE = /(^|\/)(poetry\.lock|uv\.lock|pdm\.lock|Pipfile\.lock)$/i
const PY_REQ_RE = /(^|\/)requirements[._\-]?[A-Za-z0-9._-]*\.(?:txt|in)$/
const PY_REQ_LOCK_RE = /(^|\/)constraints\.txt$/
const PY_SETUP_RE = /(^|\/)setup\.cfg$/
const PY_PIPFILE_RE = /(^|\/)Pipfile$/
const PY_PIPFILE_LOCK_RE = /(^|\/)Pipfile\.lock$/

interface Pair {
  manifest: RegExp
  lock: RegExp
  kind: 'npm' | 'python-req' | 'python-toml' | 'python-setup' | 'python-pipfile'
  /** Representative lockfile name to point the user at in the finding. */
  canonicalLock: string
}

const PAIRS: Pair[] = [
  { manifest: NPM_MANIFEST_RE, lock: NPM_LOCK_RE, kind: 'npm', canonicalLock: 'package-lock.json | pnpm-lock.yaml | yarn.lock | bun.lock' },
  { manifest: PY_TOML_RE, lock: PY_TOML_LOCK_RE, kind: 'python-toml', canonicalLock: 'poetry.lock | uv.lock | pdm.lock' },
  { manifest: PY_REQ_RE, lock: PY_REQ_LOCK_RE, kind: 'python-req', canonicalLock: 'constraints.txt' },
  { manifest: PY_PIPFILE_RE, lock: PY_PIPFILE_LOCK_RE, kind: 'python-pipfile', canonicalLock: 'Pipfile.lock' },
  // setup.cfg has no standard lockfile companion — a change to it on its
  // own isn't drift, it's just a config edit. We include the kind so the
  // check can still emit an info-level entry if a repo ships setup.cfg
  // as its only manifest; here we omit it from PAIRS so it never fires
  // a per-commit drift hit.
]

export function probeGitDrift(
  root: string,
  opts: GitDriftProbeOptions = {},
): GitDriftProbeResult {
  const maxCommits = opts.maxCommits ?? 500
  const maxHits = opts.maxHits ?? 20
  const timeout = opts.gitTimeoutMs ?? 15000
  void PY_SETUP_RE // reserved for future "setup.cfg only" classification

  const gitDir = join(root, '.git')
  if (!existsSync(gitDir)) return {}
  try {
    if (!lstatSync(gitDir).isDirectory()) return {}
  } catch {
    return {}
  }

  // Which manifests + lockfiles are present at HEAD? We use this to
  // decide (a) whether to scan drift at all for an ecosystem, and
  // (b) which ecosystems are missing a lockfile.
  let headFiles: string[]
  try {
    const raw = execFileSync(
      'git',
      ['-C', root, 'ls-tree', '-r', '--name-only', 'HEAD'],
      { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8 * 1024 * 1024 },
    )
    headFiles = raw.split('\n').map((s) => s.trim()).filter(Boolean)
  } catch {
    return {}
  }

  const hasNpmManifest = headFiles.some((f) => NPM_MANIFEST_RE.test(f))
  const hasNpmLock = headFiles.some((f) => NPM_LOCK_RE.test(f))
  const hasPyToml = headFiles.some((f) => PY_TOML_RE.test(f))
  const hasPyTomlLock = headFiles.some((f) => PY_TOML_LOCK_RE.test(f))
  const hasPyReq = headFiles.some((f) => PY_REQ_RE.test(f))
  const hasPyReqLock = headFiles.some((f) => PY_REQ_LOCK_RE.test(f))
  const hasPipfile = headFiles.some((f) => PY_PIPFILE_RE.test(f))
  const hasPipfileLock = headFiles.some((f) => PY_PIPFILE_LOCK_RE.test(f))

  const missing: NonNullable<DirectoryProbe['manifestLockfileMissing']> = []
  // Report missing lockfile once per ecosystem, named after the first
  // manifest file encountered in HEAD. A repo with 12 package.jsons in
  // a monorepo still gets one npm entry.
  if (hasNpmManifest && !hasNpmLock) {
    const first = headFiles.find((f) => NPM_MANIFEST_RE.test(f))!
    missing.push({ ecosystem: 'npm', manifestPath: first })
  }
  if ((hasPyToml && !hasPyTomlLock) || (hasPyReq && !hasPyReqLock) || (hasPipfile && !hasPipfileLock)) {
    const first =
      headFiles.find((f) => PY_TOML_RE.test(f)) ??
      headFiles.find((f) => PY_REQ_RE.test(f)) ??
      headFiles.find((f) => PY_PIPFILE_RE.test(f))!
    missing.push({ ecosystem: 'python', manifestPath: first })
  }

  // Per-ecosystem gate: only run the per-commit drift scan when a
  // lockfile exists at HEAD. A project that chose not to track resolved
  // versions is captured by `manifestLockfileMissing`, not by per-commit
  // drift hits.
  const activePairs: Pair[] = []
  if (hasNpmManifest && hasNpmLock) activePairs.push(PAIRS[0]!)
  if (hasPyToml && hasPyTomlLock) activePairs.push(PAIRS[1]!)
  if (hasPyReq && hasPyReqLock) activePairs.push(PAIRS[2]!)
  if (hasPipfile && hasPipfileLock) activePairs.push(PAIRS[3]!)

  if (activePairs.length === 0) {
    return missing.length > 0 ? { manifestLockfileMissing: missing } : {}
  }

  let shas: string[]
  try {
    const out = execFileSync(
      'git',
      ['-C', root, 'log', '--all', '--no-merges', `-n${maxCommits}`, '--pretty=format:%H'],
      { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024 },
    )
    shas = out.split('\n').map((s) => s.trim()).filter((s) => /^[0-9a-f]{40}$/i.test(s))
  } catch {
    return missing.length > 0 ? { manifestLockfileMissing: missing } : {}
  }

  const hits: NonNullable<DirectoryProbe['manifestDriftHits']> = []
  commits: for (const sha of shas) {
    if (hits.length >= maxHits) break
    let meta: string
    try {
      // --name-status gives file-level changes (A/M/D + path).
      meta = execFileSync(
        'git',
        ['-C', root, 'show', sha, '--format=%H%n%cI%n%ae', '--name-status', '--no-renames'],
        { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024 },
      )
    } catch {
      continue
    }
    const lines = meta.split('\n')
    const [headerSha, headerDate, headerEmail, ...rest] = lines
    if (!headerSha || !headerDate) continue
    const changed: string[] = []
    for (const r of rest) {
      if (!r) continue
      // name-status rows: "M\tpath" | "A\tpath" | "D\tpath"
      const m = /^[AMD]\s+(.+)$/.exec(r)
      if (m) changed.push(posix.normalize(m[1]!.replace(/\\/g, '/')))
    }
    if (changed.length === 0) continue

    for (const pair of activePairs) {
      // Collect manifest edits + lockfile edits for this ecosystem in
      // this commit. A manifest edit is "drifted" when the commit
      // touched NO lockfile of the same ecosystem — regardless of
      // which subdirectory it lives in. We don't demand the lockfile
      // sit in the same directory as the manifest because pnpm
      // workspaces, poetry monorepos and uv workspaces all move the
      // lockfile to the workspace root.
      const manifestChanges = changed.filter((p) => pair.manifest.test(p))
      if (manifestChanges.length === 0) continue
      const lockChanged = changed.some((p) => pair.lock.test(p))
      if (lockChanged) continue
      for (const path of manifestChanges) {
        hits.push({
          commit: headerSha,
          committedAt: headerDate,
          authorEmail: headerEmail || undefined,
          manifestPath: path,
          manifestKind: pair.kind,
          expectedLockfile: pair.canonicalLock,
          reason: 'manifest-without-lockfile-update',
        })
        if (hits.length >= maxHits) break commits
      }
    }
  }

  const result: GitDriftProbeResult = {}
  if (hits.length > 0) result.manifestDriftHits = hits
  if (missing.length > 0) result.manifestLockfileMissing = missing
  // dirname kept imported for future per-dir workspace-scope checks.
  void dirname
  return result
}
