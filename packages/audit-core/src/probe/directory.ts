import { readFileSync, readdirSync, statSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import type { DependencyManifest, DirectoryProbe, ShellExecCallSite, TargetSnapshot } from '../types'

// Real OpenAI keys are `sk-<48 chars of base62>` or `sk-proj-<base62>`;
// they NEVER contain hyphens or underscores in the secret portion. The
// old `/\bsk-[A-Za-z0-9_-]{20,}\b/g` happily matched product URL slugs
// like `sk-ct-sys-9222976908814636794` and variable names like
// `sk-live-secret-material`. Tighten to no-dash body, 40+ chars.
// Slack bot tokens have the shape `xoxb-<team id>-<bot id>-<signature>`
// where each segment is numeric or base62; the old pattern matched
// placeholder env values of the form `xoxb-your-<...>-token` because
// dashes were allowed. Pin the three-segment structure.
const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9]{40,}\b/g },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'github-token', re: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { name: 'slack-bot-token', re: /\bxoxb-\d{10,}-\d{10,}-[A-Za-z0-9]{20,}\b/g },
  { name: 'generic-hex-secret', re: /(?:key|token|secret|password)\s*[:=]\s*['"][A-Fa-f0-9]{32,}['"]/g },
]

// Keep `your-<anything>-(key|token|secret)` with intermediate words,
// e.g. `your-slack-bot-token`. Add explicit "fixture" and "mock" too,
// since test material often uses them in a path we did not catch.
const EXAMPLE_PATTERNS = [
  /example/i, /sample/i, /dummy/i, /placeholder/i,
  /your[-_][a-z0-9_-]*(key|token|secret)/i,
  /xxxx|xxxxxx|aaaaaa|bbbbbb|000000/i, /test[-_]?(key|token)/i, /fake[-_]?/i,
  /fixture/i, /mock/i, /must[-_]?not[-_]?surface/i,
  /^sk-(xxx|example|test|dummy|aaaa)/i,
]

const SOURCE_EXT = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.py', '.json', '.yaml', '.yml', '.env'])
// Dependency manifests get read for SRC-DEP-001 even when the extension
// is not in SOURCE_EXT (pyproject.toml, requirements*.txt). They do not
// go through the secret scanner — lockfiles and dependency lists are
// expected to contain registry package names that would false-positive.
const MANIFEST_FILENAME_RE = /^(package\.json|pyproject\.toml|requirements(?:-[a-z0-9._-]+)?\.txt)$/i
const IGNORE_DIR = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.turbo', 'coverage', '.venv', '__pycache__'])
const TEST_PATH_RE = /(^|[\\/])(__tests__|__fixtures__|tests?|fixtures?|examples?|docs?|spec)([\\/]|$)|\.(test|spec)\.[a-z]+$/i

export interface DirectoryProbeOptions {
  maxFiles?: number
  maxBytesPerFile?: number
}

export function probeDirectory(root: string, opts: DirectoryProbeOptions = {}): TargetSnapshot {
  const maxFiles = opts.maxFiles ?? 2000
  const maxBytes = opts.maxBytesPerFile ?? 512 * 1024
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
  const depManifests: DependencyManifest[] = []
  let count = 0

  const walk = (dir: string) => {
    if (count >= maxFiles) return
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      if (count >= maxFiles) return
      if (IGNORE_DIR.has(name)) continue
      const p = join(dir, name)
      let st
      try { st = statSync(p) } catch { continue }
      if (st.isDirectory()) { walk(p); continue }
      if (!st.isFile()) continue
      const ext = extname(name).toLowerCase()
      const isManifestFile = MANIFEST_FILENAME_RE.test(name)
      if (!SOURCE_EXT.has(ext) && !name.startsWith('.env') && !isManifestFile) continue
      if (st.size > maxBytes) continue
      let text: string
      try { text = readFileSync(p, 'utf8') } catch { continue }
      const rel = relative(root, p).replace(/\\/g, '/')
      count++
      probe.files.push({ path: rel })

      if (isManifestFile) {
        let dep: DependencyManifest | null = null
        if (name === 'package.json') dep = parseNpmManifest(text, rel)
        else if (name === 'pyproject.toml') dep = parsePyProjectToml(text, rel)
        else dep = parseRequirementsTxt(text, rel)
        if (dep) depManifests.push(dep)
        continue
      }

      const isTestPath = TEST_PATH_RE.test(rel)
      if (!isTestPath) {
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

      if (!isTestPath) {
        if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.mjs' || ext === '.cjs') {
          extractShellExecSitesJs(text, rel, shellHits)
        } else if (ext === '.py') {
          extractShellExecSitesPy(text, rel, shellHits)
        }
      }
    }
  }

  walk(root)
  probe.envVarsUsed = [...envSet].sort()
  probe.secretEnvVarsUsed = probe.envVarsUsed.filter((v) => /KEY|TOKEN|SECRET|PASSWORD|PASS\b/.test(v))
  if (shellHits.length > 0) probe.shellExecCallSites = shellHits
  if (depManifests.length > 0) probe.dependencyManifests = depManifests

  for (const candidate of ['scopes.json', 'auth/scopes.json', 'src/auth/scopes.json']) {
    try {
      const text = readFileSync(join(root, candidate), 'utf8')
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

// ===== SRC-SHELL-001 call-site extraction =====================================
//
// JS/TS detector covers the call shapes we see in the wild for MCP servers:
//   child_process.exec(`git ${branch}`)          → js-exec, template literal
//   execSync('cmd ' + userArg)                   → js-exec, string concat
//   spawn('sh', ['-c', cmd], { shell: true })    → js-spawn-shell
//   spawnSync(..., { shell: true })              → js-spawn-shell
//
// Python detector covers:
//   subprocess.run(f'ls {path}', shell=True)     → py-subprocess
//   subprocess.check_output('cmd ' + x, shell=True)
//   os.system(f'rm -rf {dir}')                   → py-os-system
//
// Both detectors are regex-based and intentionally conservative: they
// require that the argument to the shell-exec call be either a template
// literal / f-string with an interpolation, or a string concatenation
// expression. A fully static literal command is never flagged. The
// `taintSource` captured is the first identifier appearing inside the
// interpolation / concat; the check uses it to downgrade when the
// identifier is a well-known constant name (`CMD`, `BIN_PATH`, …).
const JS_EXEC_RE = /\b(?:child_process\.)?(exec|execSync|execFile|execFileSync)\s*\(\s*(`[^`]*\$\{([A-Za-z_$][\w$]*)[^`]*`|['"][^'"]*['"]\s*\+\s*([A-Za-z_$][\w$.]*))/g
const JS_SPAWN_SHELL_RE = /\b(?:child_process\.)?(spawn|spawnSync)\s*\(\s*(`[^`]*\$\{([A-Za-z_$][\w$]*)[^`]*`|['"][^'"]*['"]\s*\+\s*([A-Za-z_$][\w$.]*))[\s\S]{0,200}?shell\s*:\s*true/g
// Python regexes carry a dummy capturing group at position 1 so that
// the taint-source groups line up with the JS regexes at positions 3
// and 4. Keeps pushMatches a single untyped index path.
const PY_SUBPROCESS_RE = /\b(subprocess)\.(?:run|call|check_call|check_output|Popen)\s*\(\s*(f['"][^'"]*\{([A-Za-z_][\w.]*)[^'"]*['"]|['"][^'"]*['"]\s*\+\s*([A-Za-z_][\w.]*))[\s\S]{0,200}?shell\s*=\s*True/g
const PY_OS_SYSTEM_RE = /\b(os)\.system\s*\(\s*(f['"][^'"]*\{([A-Za-z_][\w.]*)[^'"]*['"]|['"][^'"]*['"]\s*\+\s*([A-Za-z_][\w.]*))/g

function extractShellExecSitesJs(text: string, rel: string, out: ShellExecCallSite[]) {
  pushMatches(text, rel, JS_EXEC_RE, 'js-exec', out)
  pushMatches(text, rel, JS_SPAWN_SHELL_RE, 'js-spawn-shell', out)
}

function extractShellExecSitesPy(text: string, rel: string, out: ShellExecCallSite[]) {
  pushMatches(text, rel, PY_SUBPROCESS_RE, 'py-subprocess', out)
  pushMatches(text, rel, PY_OS_SYSTEM_RE, 'py-os-system', out)
}

function pushMatches(text: string, rel: string, re: RegExp, kind: ShellExecCallSite['kind'], out: ShellExecCallSite[]) {
  re.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const line = text.slice(0, m.index).split('\n').length
    const snippet = (text.split('\n')[line - 1] ?? '').trim().slice(0, 240)
    const taintSource = m[3] ?? m[4] ?? undefined
    out.push({ path: rel, line, kind, snippet, taintSource })
    if (out.length > 200) break
  }
}

// ===== SRC-DEP-001 manifest parsers ===========================================
//
// Permissive parsers; a malformed manifest is logged as empty (no deps)
// rather than throwing. SRC-DEP-001 does not fire on an empty parse.

function parseNpmManifest(text: string, rel: string): DependencyManifest | null {
  let parsed: unknown
  try { parsed = JSON.parse(text) } catch { return null }
  if (!parsed || typeof parsed !== 'object') return null
  const obj = parsed as Record<string, unknown>
  const deps: Array<{ name: string; versionSpec: string }> = []
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const section = obj[key]
    if (section && typeof section === 'object' && !Array.isArray(section)) {
      for (const [name, spec] of Object.entries(section as Record<string, unknown>)) {
        if (typeof spec === 'string') deps.push({ name, versionSpec: spec })
      }
    }
  }
  if (deps.length === 0) return null
  return { path: rel, kind: 'npm', deps }
}

function parseRequirementsTxt(text: string, rel: string): DependencyManifest | null {
  const deps: Array<{ name: string; versionSpec: string }> = []
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    if (line.startsWith('-')) continue
    const m = line.match(/^([A-Za-z0-9_.-]+)\s*([<>=!~].*)?$/)
    if (m) deps.push({ name: m[1]!, versionSpec: (m[2] ?? '').trim() })
  }
  if (deps.length === 0) return null
  return { path: rel, kind: 'python-req', deps }
}

// pyproject.toml parser is intentionally narrow — just the two
// dependency conventions the bulk of MCP-Python servers use. Full TOML
// parsing is not pulled in as a dependency; the two shapes are:
//
//   [project]
//   dependencies = ["mcp>=1.27.2", "httpx>=0.27"]
//
//   [tool.poetry.dependencies]
//   mcp = "^1.27.2"
//   httpx = "^0.27"
//
// Anything more exotic is parsed as empty and the check does not fire.
function parsePyProjectToml(text: string, rel: string): DependencyManifest | null {
  const deps: Array<{ name: string; versionSpec: string }> = []

  const projDepsMatch = text.match(/\[project\][\s\S]*?dependencies\s*=\s*\[([\s\S]*?)\]/)
  if (projDepsMatch) {
    const inner = projDepsMatch[1]!
    for (const item of inner.split(/[,\n]/)) {
      const s = item.trim().replace(/^['"]|['"]$/g, '')
      if (!s) continue
      const m = s.match(/^([A-Za-z0-9_.-]+)\s*([<>=!~].*)?$/)
      if (m) deps.push({ name: m[1]!, versionSpec: (m[2] ?? '').trim() })
    }
  }

  const poetrySection = text.match(/\[tool\.poetry\.dependencies\]([\s\S]*?)(?=\n\[|$)/)
  if (poetrySection) {
    for (const line of poetrySection[1]!.split('\n')) {
      const s = line.trim()
      if (!s || s.startsWith('#')) continue
      const m = s.match(/^([A-Za-z0-9_.-]+)\s*=\s*['"]([^'"]+)['"]/)
      if (m) deps.push({ name: m[1]!, versionSpec: m[2]! })
    }
  }

  if (deps.length === 0) return null
  return { path: rel, kind: 'python-toml', deps }
}
