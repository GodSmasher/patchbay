import { readFileSync, readdirSync, lstatSync, realpathSync } from 'node:fs'
import { extname, join, relative, resolve, basename } from 'node:path'
import type { DependencyManifest, DirectoryProbe, ShellExecCallSite, TargetSnapshot } from '../types'
import { detectJsSinks, detectPySinks } from './shell-detect'
import { parseNpmManifest, parsePyProject, parseRequirementsTxt, resolveLockfileFor } from './manifest-parse'
import { probeGitHistory, type GitHistoryProbeOptions } from './git-history'
import { probeGitDrift, type GitDriftProbeOptions } from './git-drift'
import { READABLE_SOURCE_LANGUAGES, sourceLanguageForExtension } from './source-languages'
import { looksLikeSecretEnvName } from '../lib/secret-env-name'

// Tightened secret detectors (unchanged from v0.14).
// Real OpenAI keys are `sk-<48 chars of base62>` or `sk-proj-<base62>`;
// they NEVER contain hyphens or underscores in the secret portion. The
// old `/\bsk-[A-Za-z0-9_-]{20,}\b/g` happily matched product URL slugs
// like `sk-ct-sys-9222976908814636794` and variable names like
// `sk-live-secret-material`. Tighten to no-dash body, 40+ chars.
const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9]{40,}\b/g },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'github-token', re: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { name: 'slack-bot-token', re: /\bxoxb-\d{10,}-\d{10,}-[A-Za-z0-9]{20,}\b/g },
  { name: 'generic-hex-secret', re: /(?:key|token|secret|password)\s*[:=]\s*['"][A-Fa-f0-9]{32,}['"]/g },
]

const EXAMPLE_PATTERNS = [
  /example/i, /sample/i, /dummy/i, /placeholder/i,
  /your[-_][a-z0-9_-]*(key|token|secret)/i,
  /xxxx|xxxxxx|aaaaaa|bbbbbb|000000/i, /test[-_]?(key|token)/i, /fake[-_]?/i,
  /fixture/i, /mock/i, /must[-_]?not[-_]?surface/i,
  /^sk-(xxx|example|test|dummy|aaaa)/i,
]

// Keep in sync with source-languages.ts. This is the read gate for the
// working-tree scan, not the list of source languages: config formats are
// read for secrets/env, and unlisted languages are recorded by the walker
// (see sourceLanguageForExtension) but never opened.
const SOURCE_EXT = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx',
  '.py', '.json', '.yaml', '.yml', '.env',
])
const READABLE_LANGUAGE_SET = new Set<string>(READABLE_SOURCE_LANGUAGES)

/** Dependency manifest filenames — opened for SRC-DEP-001 regardless of SOURCE_EXT. */
const MANIFEST_FILENAME_RE =
  /^(package\.json|pyproject\.toml|requirements(?:[._\-]?[A-Za-z0-9._-]+)?\.(?:txt|in)|constraints\.txt|setup\.cfg|Pipfile|poetry\.lock|uv\.lock|pdm\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock)$/i

/**
 * Directories to skip at ANY depth. These are names that only ever appear
 * as directories, and only ever hold machine-generated, vendored, or tool
 * cache output. Fable review REG-WALK-01: this set USED to also contain
 * `.env`, `env`, `lib`, `out`, `target`, `vendor`, and the check ran
 * against every entry (files included), so a file named `.env` was
 * silently skipped (and SECRET-001 never saw tokens inside it). The set
 * is now applied only to directories, and names that commonly appear
 * as legitimate source directories at non-root depth live in
 * `IGNORE_DIR_TOPLEVEL`.
 */
const IGNORE_DIR = new Set([
  'node_modules', '.git', 'dist', '.next', '.turbo', 'coverage',
  '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.tox', '.nox', 'site-packages',
  '.output', '.vercel', '.svelte-kit', '.yarn',
  '.husky', '.idea', '.vscode', '.cache', '.parcel-cache',
])

/**
 * Names skipped ONLY at the repo root — compiled output or vendored
 * dependencies live there under these names, but at non-root depth they
 * are routinely legitimate source directories (`src/lib`, `src/env`,
 * `packages/foo/build`, etc.).
 */
const IGNORE_DIR_TOPLEVEL = new Set([
  'lib', 'out', 'target', 'vendor', 'build',
])

/**
 * Test / fixture / example paths we skip for source-level checks but
 * NOT for secret scanning (secrets in fixtures are still worth noting).
 * Narrowed vs v0.14: now matches ONLY top-level `docs/`, `examples/`,
 * `spec/` (so `src/docs/*.ts` isn't excluded), and adds the pytest and
 * e2e names that were missing.
 */
const TEST_PATH_PATTERNS: RegExp[] = [
  /(^|[\\/])(__tests__|__fixtures__|__mocks__|tests?|fixtures?|cypress|playwright|e2e)([\\/])/i,
  /(^|[\\/])(test_[^\\/]+\.py|[^\\/]+_test\.py|conftest\.py)$/i,
  /\.(test|spec|e2e-spec|test-d)\.[a-z]+$/i,
  // top-level docs / examples / spec only
  /^(docs?|examples?|samples?|spec|testing|integration-tests?)([\\/])/i,
]

function isTestPath(rel: string): boolean {
  return TEST_PATH_PATTERNS.some((re) => re.test(rel))
}

/**
 * Scanner-corpus layouts: a detector's positive / negative / golden
 * training files hold synthetic shaped-like-real inputs that must not
 * surface as SECRET-001 findings (e.g. `sk-ABCDEF...` dummy keys in
 * bench/validation/SECRET-001/positive-corpus.json).
 *
 * DIFFERENT from TEST_PATH_PATTERNS on purpose. Fable review dec-2026
 * rounds 2 and 3:
 * (1) patterns are **root-anchored**, so `src/validation/auth.ts` and
 *     `src/nltk_client/corpora/loader.py` still run every check; only
 *     repo-root `bench/`, `corpus/`, `golden/`, `validation/` qualify.
 * (2) matching this does **not** silence SRC-SHELL-001 — only
 *     SECRET-001. The shell-sink gate remains TEST_PATH_PATTERNS alone.
 * (3) the filename ITSELF must also look like a fixture:
 *     `positive-corpus.json`, `negative-corpus.yaml`, `golden.json`,
 *     `fixture-snapshots.json`, `sample-input.txt`. A `validation/.env`
 *     or `bench/config.yaml` with a real token is NOT exempted — a
 *     hostile or careless repo cannot park a live key under
 *     `validation/` to evade the scan.
 */
const CORPUS_PATH_PATTERNS: RegExp[] = [
  /^(bench(?:marks?)?|corpus|corpora|golden|validation)([\\/])/i,
]
const CORPUS_FIXTURE_FILENAME_RE = /(?:^|[\\\/_.-])(?:positive|negative|corpus|corpora|golden|fixture|sample|snapshot|baseline)(?:[^\\\/]*)$/i

/**
 * Data files in a repo-root benchmark / corpus directory whose name does
 * not carry a fixture word (`benchmarks/quality/dataset_100.json`). These
 * are usually synthetic test cases, but the name does not prove it, so a
 * hit is still reported, as a low "check this" note instead of a critical
 * leak. Only data formats qualify: a `.env`, config or source file under
 * `benchmarks/` keeps full severity.
 */
const BENCH_DATA_EXT_RE = /\.(?:json|jsonl|ndjson|csv|tsv)$/i

function isBenchDataPath(rel: string): boolean {
  if (!CORPUS_PATH_PATTERNS.some((re) => re.test(rel))) return false
  return BENCH_DATA_EXT_RE.test(rel)
}

function isCorpusPath(rel: string): boolean {
  if (!CORPUS_PATH_PATTERNS.some((re) => re.test(rel))) return false
  return CORPUS_FIXTURE_FILENAME_RE.test(rel)
}

export interface DirectoryProbeOptions {
  maxFiles?: number
  maxBytesPerFile?: number
  /**
   * When true (default), probe the repo's git history for secrets that
   * have been committed and later removed from the working tree (powers
   * SRC-GIT-SECRET-001). Skip by setting to false for throw-away scans
   * or when the caller knows the repo is a submodule / lives outside
   * the directory.
   */
  probeGitHistory?: boolean
  gitHistory?: GitHistoryProbeOptions
  /**
   * When true (default), probe the repo's git history for commits that
   * edited a dependency manifest without updating the matching
   * lockfile (SRC-DRIFT-001). Shares `.git` access with
   * `probeGitHistory` — if both are disabled, git is never invoked.
   */
  probeGitDrift?: boolean
  gitDrift?: GitDriftProbeOptions
}

export function probeDirectory(root: string, opts: DirectoryProbeOptions = {}): TargetSnapshot {
  const maxFiles = opts.maxFiles ?? 2000
  const maxBytes = opts.maxBytesPerFile ?? 512 * 1024
  const rootAbs = resolve(root)
  // realpath the root once so a root given as a symlink is still correctly
  // recognised as "inside the root" for the symlink-safety check.
  let rootReal: string
  try {
    rootReal = realpathSync(rootAbs)
  } catch {
    rootReal = rootAbs
  }

  const probe: DirectoryProbe = {
    root,
    files: [],
    secretHits: [],
    envVarsUsed: [],
    secretEnvVarsUsed: [],
    hasRefreshTokenPath: false,
  }
  const envSet = new Set<string>()
  const shellHits: ShellExecCallSite[] = []
  const manifestFiles: Array<{ absPath: string; rel: string; name: string }> = []
  const transport = { streamableHttp: false, sse: false, stdio: false }
  let count = 0
  let truncated = false
  let skippedLarge = 0
  const visitedReal = new Set<string>()
  const sourceLanguageStats = new Map<string, { language: string; files: number; examples: string[] }>()
  const noteSourceLanguage = (language: string, rel: string) => {
    let entry = sourceLanguageStats.get(language)
    if (!entry) {
      entry = { language, files: 0, examples: [] }
      sourceLanguageStats.set(language, entry)
    }
    entry.files++
    // Keep the lexicographically first three paths so evidence is stable
    // regardless of filesystem readdir order.
    if (entry.examples.length < 3) {
      entry.examples.push(rel)
      entry.examples.sort()
    } else if (rel < entry.examples[entry.examples.length - 1]!) {
      entry.examples[entry.examples.length - 1] = rel
      entry.examples.sort()
    }
  }

  const walk = (dir: string, depth: number) => {
    if (count >= maxFiles) { truncated = true; return }
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      if (count >= maxFiles) { truncated = true; return }
      const p = join(dir, name)
      let st
      try { st = lstatSync(p) } catch { continue }
      // SEC-PROBE-01: never follow symlinks out of root. We allow a
      // symlink only if its realpath is still under the root's realpath.
      // For files we also require realpath stability so a symlink to
      // /proc/self/environ (size 0) can't bypass the size cap.
      if (st.isSymbolicLink()) {
        try {
          const real = realpathSync(p)
          if (!insideRoot(real, rootReal)) continue
          // use realpath's stats for size / type
          const realSt = lstatSync(real)
          if (realSt.isDirectory()) {
            if (shouldIgnoreDir(name, depth)) continue
            if (visitedReal.has(real)) continue
            visitedReal.add(real)
            walk(real, depth + 1)
            continue
          }
          if (!realSt.isFile()) continue
          if (visitedReal.has(real)) continue
          visitedReal.add(real)
          handleFile(real, p, name, realSt.size)
          continue
        } catch { continue }
      }
      if (st.isDirectory()) {
        // REG-WALK-01: ignore-list is now applied ONLY to directories,
        // and only to names that make sense at this depth.
        if (shouldIgnoreDir(name, depth)) continue
        const realDir = tryRealpath(p)
        if (realDir) {
          if (visitedReal.has(realDir)) continue
          visitedReal.add(realDir)
        }
        walk(p, depth + 1)
        continue
      }
      if (!st.isFile()) continue
      handleFile(p, p, name, st.size)
    }
  }

  const shouldIgnoreDir = (name: string, depth: number): boolean => {
    if (IGNORE_DIR.has(name)) return true
    if (depth === 0 && IGNORE_DIR_TOPLEVEL.has(name)) return true
    return false
  }

  const handleFile = (readPath: string, logicalPath: string, name: string, size: number) => {
    const ext = extname(name).toLowerCase()
    const rel = relative(rootAbs, logicalPath).replace(/\\/g, '/')
    // Record every source language the walk sees, including languages the
    // read gate below rejects. SRC-COVERAGE-001 turns those into an explicit
    // info finding instead of letting the report read as "all clean".
    const sourceLanguage = sourceLanguageForExtension(ext)
    if (sourceLanguage) noteSourceLanguage(sourceLanguage, rel)
    const isManifestFile = MANIFEST_FILENAME_RE.test(name)
    if (!SOURCE_EXT.has(ext) && !name.startsWith('.env') && !isManifestFile) return
    if (size > maxBytes) { skippedLarge++; return }
    let text: string
    try {
      const buf = readFileSync(readPath)
      // UTF-16 LE/BE BOM → decode; otherwise assume UTF-8 (strip BOM if present).
      if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
        text = buf.toString('utf16le')
      } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        // UTF-16 BE: swap bytes to LE and decode
        const swapped = Buffer.alloc(buf.length)
        for (let i = 0; i + 1 < buf.length; i += 2) {
          swapped[i] = buf[i + 1]!
          swapped[i + 1] = buf[i]!
        }
        text = swapped.toString('utf16le')
      } else {
        text = buf.toString('utf8')
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
      }
    } catch {
      return
    }
    count++
    probe.files.push({ path: rel })

    if (isManifestFile) {
      manifestFiles.push({ absPath: readPath, rel, name })
      // Lockfiles are read via resolveLockfileFor, not as their own manifest.
      return
    }

    const isTest = isTestPath(rel)
    const isCorpus = isCorpusPath(rel)
    if (!isTest && !isCorpus) {
      for (const { name: pname, re } of SECRET_PATTERNS) {
        re.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = re.exec(text)) !== null) {
          if (EXAMPLE_PATTERNS.some((p) => p.test(m![0]))) continue
          const line = text.slice(0, m.index).split('\n').length
          const lineText = text.split('\n')[line - 1] ?? ''
          if (EXAMPLE_PATTERNS.some((p) => p.test(lineText))) continue
          probe.secretHits.push({ path: rel, line, pattern: pname, match: m[0], ...(isBenchDataPath(rel) ? { testData: true } : {}) })
          if (probe.secretHits.length > 100) break
        }
      }
    }

    const envRe = /process\.env\.([A-Z0-9_]+)|os\.environ\[['"]([A-Z0-9_]+)['"]\]|os\.getenv\(['"]([A-Z0-9_]+)['"]/g
    let em: RegExpExecArray | null
    while ((em = envRe.exec(text)) !== null) {
      const v = em[1] ?? em[2] ?? em[3]
      if (v) envSet.add(v)
    }

    if (/refresh[_-]?token/i.test(text) && /\b(fetch|axios|request|post|http)\b/i.test(text)) {
      probe.hasRefreshTokenPath = true
    }

    if (!isTest) {
      if (ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts' || ext === '.js' || ext === '.mjs' || ext === '.cjs' || ext === '.jsx') {
        const res = detectJsSinks(text, rel, shellHits)
        if (res.transport.streamableHttp) transport.streamableHttp = true
        if (res.transport.sse) transport.sse = true
        if (res.transport.stdio) transport.stdio = true
      } else if (ext === '.py') {
        const res = detectPySinks(text, rel, shellHits)
        if (res.transport.streamableHttp) transport.streamableHttp = true
        if (res.transport.sse) transport.sse = true
        if (res.transport.stdio) transport.stdio = true
      }
    }
  }

  walk(rootAbs, 0)
  probe.envVarsUsed = [...envSet].sort()
  probe.secretEnvVarsUsed = probe.envVarsUsed.filter(looksLikeSecretEnvName)
  if (shellHits.length > 0) probe.shellExecCallSites = shellHits
  if (truncated) probe.truncated = true
  if (skippedLarge > 0) probe.skippedLargeCount = skippedLarge
  if (transport.streamableHttp || transport.sse || transport.stdio) probe.transportSignals = transport
  const sourceLanguagesSeen = [...sourceLanguageStats.values()]
    .sort((a, b) => b.files - a.files || a.language.localeCompare(b.language))
  probe.sourceLanguages = {
    seen: sourceLanguagesSeen,
    readable: sourceLanguagesSeen
      .map((entry) => entry.language)
      .filter((language) => READABLE_LANGUAGE_SET.has(language)),
  }

  // Parse manifests + attach resolved versions.
  const depManifests: DependencyManifest[] = []
  for (const mf of manifestFiles) {
    let buf: string
    try { buf = readFileSync(mf.absPath, 'utf8') } catch { continue }
    if (buf.charCodeAt(0) === 0xfeff) buf = buf.slice(1)
    let parsed: DependencyManifest | null = null
    const name = mf.name.toLowerCase()
    if (name === 'package.json') parsed = parseNpmManifest(buf, mf.rel)
    else if (name === 'pyproject.toml') parsed = parsePyProject(buf, mf.rel)
    else if (name === 'setup.cfg' || name === 'pipfile') parsed = null // not supported yet; aggregate elsewhere
    else if (/^requirements/i.test(name) || /\.(?:txt|in)$/i.test(name) || name === 'constraints.txt') parsed = parseRequirementsTxt(buf, mf.rel)
    if (!parsed) continue
    // Resolve lockfile relative to this manifest.
    try {
      const resolved = resolveLockfileFor(parsed.kind, mf.absPath, rootReal)
      if (resolved) parsed.resolvedVersions = resolved
    } catch { /* lockfile read failed, carry on without */ }
    depManifests.push(parsed)
  }
  if (depManifests.length > 0) probe.dependencyManifests = depManifests

  // Git-history secret scan — opt-out, default-on. We run this AFTER
  // the working-tree walk has collected its secretHits so the history
  // probe can dedupe against them (a live HEAD leak is SECRET-001, not
  // a history ghost). Probe failures are recorded in gitHistoryProbe
  // so a quiet pass is distinguishable from "git wasn't there".
  if (opts.probeGitHistory !== false) {
    const gh = probeGitHistory(rootAbs, probe.secretHits, opts.gitHistory)
    if (gh.gitHistorySecretHits) probe.gitHistorySecretHits = gh.gitHistorySecretHits
    if (gh.gitHistoryProbe) probe.gitHistoryProbe = gh.gitHistoryProbe
  }

  // Manifest drift between commits (SRC-DRIFT-001). Separate from the
  // secret-history probe above so a caller can disable one without
  // disabling the other.
  if (opts.probeGitDrift !== false) {
    const gd = probeGitDrift(rootAbs, opts.gitDrift)
    if (gd.manifestDriftHits) probe.manifestDriftHits = gd.manifestDriftHits
    if (gd.manifestLockfileMissing) probe.manifestLockfileMissing = gd.manifestLockfileMissing
  }

  for (const candidate of ['scopes.json', 'auth/scopes.json', 'src/auth/scopes.json']) {
    try {
      const text = readFileSync(join(rootAbs, candidate), 'utf8')
      const parsed = JSON.parse(text) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const manifest: Record<string, string[]> = {}
        for (const [tool, scopes] of Object.entries(parsed as Record<string, unknown>)) {
          if (Array.isArray(scopes) && scopes.every((s) => typeof s === 'string')) {
            manifest[tool] = scopes as string[]
          }
        }
        probe.scopeManifest = manifest
        break
      }
    } catch {
      // not present or unreadable; try next
    }
  }

  return {
    kind: 'directory',
    target: root,
    directory: probe,
    capturedAt: new Date().toISOString(),
  }
}

function insideRoot(p: string, root: string): boolean {
  const rel = relative(root, p)
  if (rel.length === 0) return true
  if (rel.startsWith('..')) return false
  if (/^[\\/]/.test(rel)) return false
  if (/^[a-z]:[\\/]/i.test(rel)) return false
  return true
}

function tryRealpath(p: string): string | null {
  try { return realpathSync(p) } catch { return null }
}

// Keep the old names exported for backwards compatibility — other code
// in audit-core imports probeDirectory directly; nothing imports the
// private helpers. basename import kept intentionally for possible future
// use; the manifest-parse module handles its own filename matching.
void basename
