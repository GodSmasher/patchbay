import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync } from 'node:fs'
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
 *     Cargo.toml           changed without Cargo.lock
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
const CARGO_MANIFEST_RE = /(^|\/)Cargo\.toml$/
const CARGO_LOCK_RE = /(^|\/)Cargo\.lock$/

interface Pair {
  manifest: RegExp
  lock: RegExp
  kind: 'npm' | 'python-req' | 'python-toml' | 'python-setup' | 'python-pipfile' | 'cargo'
  /** Representative lockfile name to point the user at in the finding. */
  canonicalLock: string
}

const PAIRS: Pair[] = [
  { manifest: NPM_MANIFEST_RE, lock: NPM_LOCK_RE, kind: 'npm', canonicalLock: 'package-lock.json | pnpm-lock.yaml | yarn.lock | bun.lock' },
  { manifest: PY_TOML_RE, lock: PY_TOML_LOCK_RE, kind: 'python-toml', canonicalLock: 'poetry.lock | uv.lock | pdm.lock' },
  { manifest: PY_REQ_RE, lock: PY_REQ_LOCK_RE, kind: 'python-req', canonicalLock: 'constraints.txt' },
  { manifest: PY_PIPFILE_RE, lock: PY_PIPFILE_LOCK_RE, kind: 'python-pipfile', canonicalLock: 'Pipfile.lock' },
  { manifest: CARGO_MANIFEST_RE, lock: CARGO_LOCK_RE, kind: 'cargo', canonicalLock: 'Cargo.lock' },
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
  const hasCargoManifest = headFiles.some((f) => CARGO_MANIFEST_RE.test(f))
  const hasCargoLock = headFiles.some((f) => CARGO_LOCK_RE.test(f))

  const missing: NonNullable<DirectoryProbe['manifestLockfileMissing']> = []
  // Report missing lockfile once per ecosystem, named after the first
  // manifest in HEAD that actually declares a dependency. A repo with 12
  // package.jsons in a monorepo still gets one npm entry. A manifest that
  // declares nothing (a package.json holding only scripts, a pyproject.toml
  // holding only tool configuration) has nothing a lockfile could pin, so
  // it is no finding.
  if (hasNpmManifest && !hasNpmLock) {
    const first = headFiles.find((f) => NPM_MANIFEST_RE.test(f) && declaresDependencies(root, f))
    if (first) missing.push({ ecosystem: 'npm', manifestPath: first })
  }
  if ((hasPyToml && !hasPyTomlLock) || (hasPyReq && !hasPyReqLock) || (hasPipfile && !hasPipfileLock)) {
    const first =
      (hasPyToml && !hasPyTomlLock
        ? headFiles.find((f) => PY_TOML_RE.test(f) && declaresDependencies(root, f))
        : undefined) ??
      (hasPyReq && !hasPyReqLock
        ? headFiles.find((f) => PY_REQ_RE.test(f) && declaresDependencies(root, f))
        : undefined) ??
      (hasPipfile && !hasPipfileLock
        ? headFiles.find((f) => PY_PIPFILE_RE.test(f) && declaresDependencies(root, f))
        : undefined)
    if (first) missing.push({ ecosystem: 'python', manifestPath: first })
  }
  if (hasCargoManifest && !hasCargoLock) {
    // Cargo's own guidance splits by crate kind: a library should not
    // commit Cargo.lock (downstream resolves its own), a binary should,
    // so the resolved set that ships is the one that was reviewed. Only
    // a binary crate ([[bin]] or src/main.rs) with dependencies is a
    // finding here.
    const first = headFiles.find(
      (f) => CARGO_MANIFEST_RE.test(f) && declaresDependencies(root, f) && isBinaryCrate(root, f, headFiles),
    )
    if (first) missing.push({ ecosystem: 'cargo', manifestPath: first })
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
  if (hasCargoManifest && hasCargoLock) activePairs.push(PAIRS[4]!)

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

/**
 * Does this manifest declare at least one dependency? A file that cannot
 * be read or parsed counts as yes, so a broken manifest never hides a
 * finding.
 */
export function declaresDependencies(root: string, relPath: string): boolean {
  let text: string
  try {
    text = readFileSync(join(root, relPath), 'utf8')
  } catch {
    return true
  }
  return manifestDeclaresDependencies(relPath, text)
}

export function manifestDeclaresDependencies(relPath: string, text: string): boolean {
  if (NPM_MANIFEST_RE.test(relPath)) {
    try {
      const pkg = JSON.parse(text) as Record<string, unknown>
      for (const key of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
        const block = pkg[key]
        if (block && typeof block === 'object' && Object.keys(block).length > 0) return true
      }
      return false
    } catch {
      return true
    }
  }
  if (PY_TOML_RE.test(relPath)) return pyprojectDeclaresDependencies(text)
  if (PY_PIPFILE_RE.test(relPath)) {
    return tomlSectionHasEntry(text, /^\[(?:packages|dev-packages)\]\s*$/)
  }
  if (CARGO_MANIFEST_RE.test(relPath)) return cargoDeclaresDependencies(text)
  if (PY_REQ_RE.test(relPath)) {
    return text.split('\n').some((line) => {
      const t = line.trim()
      return t.length > 0 && !t.startsWith('#')
    })
  }
  return true
}

function pyprojectDeclaresDependencies(text: string): boolean {
  // PEP 621: dependencies = ["a", "b"], also inside optional-dependencies
  // and dependency-groups tables. An array with a quoted entry is a yes.
  const arrays = text.matchAll(/^\s*(?:dependencies|[A-Za-z0-9_.-]+)\s*=\s*\[([^\]]*)\]/gm)
  let section = ''
  const lines = text.split('\n')
  const sectionAt: string[] = []
  for (const line of lines) {
    const m = /^\s*\[+([^\]]+)\]+\s*$/.exec(line)
    if (m) section = m[1]!.trim()
    sectionAt.push(section)
  }
  for (const m of arrays) {
    const lineNo = text.slice(0, m.index).split('\n').length - 1
    const where = sectionAt[lineNo] ?? ''
    const key = /^\s*([A-Za-z0-9_.-]+)/.exec(m[0])![1]!
    const isDependencyArray =
      (where === 'project' && key === 'dependencies') ||
      where === 'project.optional-dependencies' ||
      where === 'dependency-groups'
    if (isDependencyArray && /["']/.test(m[1]!)) return true
  }
  // Poetry: [tool.poetry.dependencies] and group tables, one key per package.
  // The interpreter constraint `python = "..."` is no dependency.
  return tomlSectionHasEntry(
    text,
    /^\[tool\.poetry\.(?:dependencies|dev-dependencies|group\.[^.\]]+\.dependencies)\]\s*$/,
    (key) => key !== 'python',
  )
}

function tomlSectionHasEntry(
  text: string,
  header: RegExp,
  counts: (key: string) => boolean = () => true,
): boolean {
  let inside = false
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inside = header.test(line)
      continue
    }
    if (!inside || line.length === 0 || line.startsWith('#')) continue
    const m = /^["']?([A-Za-z0-9_.-]+)["']?\s*=/.exec(line)
    if (m && counts(m[1]!)) return true
  }
  return false
}

function cargoDeclaresDependencies(text: string): boolean {
  // [dependencies] / [dev-dependencies] / [build-dependencies], the
  // target-specific [target.'cfg(...)'.dependencies] form, workspace
  // inheritance tables, and the [dependencies.<name>] sub-table form.
  // An empty [dependencies] table declares nothing, same rule as an
  // empty package.json dependencies block.
  return tomlSectionHasEntry(
    text,
    /^\[(?:(?:dev-|build-)?dependencies(?:\.[^\]]+)?|target\..+\.(?:dev-|build-)?dependencies(?:\.[^\]]+)?|workspace\.dependencies(?:\.[^\]]+)?)\]\s*$/,
  )
}

/**
 * Does this Cargo.toml build a binary? Either it says so ([[bin]]) or
 * the conventional src/main.rs sits next to it at HEAD. A library-only
 * crate is not expected to commit Cargo.lock.
 */
export function isBinaryCrate(root: string, relPath: string, headFiles: string[]): boolean {
  const dir = posix.dirname(relPath.replace(/\\/g, '/'))
  const mainRs = dir === '.' ? 'src/main.rs' : `${dir}/src/main.rs`
  if (headFiles.includes(mainRs)) return true
  try {
    const text = readFileSync(join(root, relPath), 'utf8')
    return /^\s*\[\[bin\]\]\s*$/m.test(text)
  } catch {
    // Unreadable manifest: do not invent a binary, so no finding.
    return false
  }
}
