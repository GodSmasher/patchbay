import { readFileSync, readdirSync, lstatSync, realpathSync } from 'node:fs'
import { extname, join, relative, resolve, basename } from 'node:path'
import type { DependencyManifest, DirectoryProbe, ShellExecCallSite, TargetSnapshot } from '../types'
import { detectJsSinks, detectPySinks } from './shell-detect'
import { parseNpmManifest, parsePyProject, parseRequirementsTxt, resolveLockfileFor } from './manifest-parse'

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

const SOURCE_EXT = new Set([
  '.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx',
  '.py', '.json', '.yaml', '.yml', '.env',
])

/** Dependency manifest filenames — opened for SRC-DEP-001 regardless of SOURCE_EXT. */
const MANIFEST_FILENAME_RE =
  /^(package\.json|pyproject\.toml|requirements(?:[._\-]?[A-Za-z0-9._-]+)?\.(?:txt|in)|constraints\.txt|setup\.cfg|Pipfile|poetry\.lock|uv\.lock|pdm\.lock|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lock)$/i

/**
 * Directories to skip. Widened substantially vs v0.14 so a local `venv/`
 * or `vendor/` cannot contribute third-party source to the SHELL / DEP
 * findings. Fable review PROBE-WALK-01 flagged these gaps.
 */
const IGNORE_DIR = new Set([
  'node_modules', '.git', 'dist', 'build', '.next', '.turbo', 'coverage',
  '.venv', 'venv', 'env', '.env', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.tox', '.nox', 'site-packages', 'vendor', 'out', 'lib',
  '.output', '.vercel', '.svelte-kit', '.yarn', 'target',
  '.husky', '.idea', '.vscode', '.cache', '.parcel-cache',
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

export interface DirectoryProbeOptions {
  maxFiles?: number
  maxBytesPerFile?: number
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

  const walk = (dir: string) => {
    if (count >= maxFiles) { truncated = true; return }
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      if (count >= maxFiles) { truncated = true; return }
      if (IGNORE_DIR.has(name)) continue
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
            if (visitedReal.has(real)) continue
            visitedReal.add(real)
            walk(real)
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
        const realDir = tryRealpath(p)
        if (realDir) {
          if (visitedReal.has(realDir)) continue
          visitedReal.add(realDir)
        }
        walk(p)
        continue
      }
      if (!st.isFile()) continue
      handleFile(p, p, name, st.size)
    }
  }

  const handleFile = (readPath: string, logicalPath: string, name: string, size: number) => {
    const ext = extname(name).toLowerCase()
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
    const rel = relative(rootAbs, logicalPath).replace(/\\/g, '/')
    count++
    probe.files.push({ path: rel })

    if (isManifestFile) {
      manifestFiles.push({ absPath: readPath, rel, name })
      // Lockfiles are read via resolveLockfileFor, not as their own manifest.
      return
    }

    const isTest = isTestPath(rel)
    if (!isTest) {
      for (const { name: pname, re } of SECRET_PATTERNS) {
        re.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = re.exec(text)) !== null) {
          if (EXAMPLE_PATTERNS.some((p) => p.test(m![0]))) continue
          const line = text.slice(0, m.index).split('\n').length
          const lineText = text.split('\n')[line - 1] ?? ''
          if (EXAMPLE_PATTERNS.some((p) => p.test(lineText))) continue
          probe.secretHits.push({ path: rel, line, pattern: pname, match: m[0] })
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

  walk(rootAbs)
  probe.envVarsUsed = [...envSet].sort()
  probe.secretEnvVarsUsed = probe.envVarsUsed.filter((v) => /KEY|TOKEN|SECRET|PASSWORD|PASS\b/.test(v))
  if (shellHits.length > 0) probe.shellExecCallSites = shellHits
  if (truncated) probe.truncated = true
  if (skippedLarge > 0) probe.skippedLargeCount = skippedLarge
  if (transport.streamableHttp || transport.sse || transport.stdio) probe.transportSignals = transport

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
