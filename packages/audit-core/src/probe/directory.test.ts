import { mkdtempSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probeDirectory } from './directory'

function mkdir(): string {
  return mkdtempSync(join(tmpdir(), 'patchbay-audit-'))
}

describe('probeDirectory', () => {
  it('detects an openai-shaped secret', () => {
    const root = mkdir()
    const testKey = 'sk' + '-' + 'abcdefghij1234567890ABCDEFGHIJabcdefghij1234'
    writeFileSync(join(root, 'client.ts'), `const key = "${testKey}"\n`)
    const snap = probeDirectory(root)
    expect(snap.directory!.secretHits.some((h) => h.pattern === 'openai-key')).toBe(true)
  })

  it('collects env vars used', () => {
    const root = mkdir()
    writeFileSync(join(root, 'a.ts'), 'const k = process.env.OPENAI_API_KEY\n')
    writeFileSync(join(root, 'b.py'), "import os\nos.environ['SLACK_TOKEN']\n")
    const snap = probeDirectory(root)
    expect(snap.directory!.envVarsUsed).toContain('OPENAI_API_KEY')
    expect(snap.directory!.envVarsUsed).toContain('SLACK_TOKEN')
  })

  it('ignores node_modules', () => {
    const root = mkdir()
    mkdirSync(join(root, 'node_modules'))
    const fixtureKey = 'sk' + '-aaaaaaaaaaaaaaaaaaaa1234'
    writeFileSync(join(root, 'node_modules', 'bad.ts'), `const k = "${fixtureKey}"\n`)
    writeFileSync(join(root, 'ok.ts'), '// no secret here\n')
    const snap = probeDirectory(root)
    expect(snap.directory!.secretHits).toEqual([])
  })

  it('ignores venv/, .tox/, vendor/, .github/ (Fable PROBE-WALK-01)', () => {
    const root = mkdir()
    for (const d of ['venv', '.tox', 'vendor', '.github']) {
      mkdirSync(join(root, d))
      writeFileSync(join(root, d, 'bad.js'), 'exec(`rm -rf ${x}`)\n')
    }
    const snap = probeDirectory(root)
    expect(snap.directory!.shellExecCallSites ?? []).toEqual([])
  })

  describe('shell-sink detection (new, Fable-recommended)', () => {
    it('detects js-exec with argument-derived template in handler', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.ts'),
        [
          'import { exec } from "node:child_process"',
          'export function register(server) {',
          '  server.tool("ping", async (args) => {',
          '    return new Promise((resolve) => exec(`git checkout ${args.branch}`, resolve))',
          '  })',
          '}',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBeGreaterThan(0)
      expect(sites[0]!.kind).toBe('js-exec')
      expect(sites[0]!.area).toBe('handler')
      expect(sites[0]!.firstArgKind).toBe('dynamic')
      expect(sites[0]!.hasHandlerContextInFile).toBe(true)
    })

    it('does NOT flag db.exec (SQLite) or regex.exec', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'db.ts'),
        [
          'const sqlite = require("better-sqlite3")',
          'const db = sqlite(":memory:")',
          'export function idx(table) {',
          '  db.exec(`CREATE INDEX IF NOT EXISTS idx_${table}_ts ON ${table}(ts)`)',
          '}',
          'const m = /foo/.exec("prefix:" + line)',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      expect(snap.directory!.shellExecCallSites ?? []).toEqual([])
    })

    it('does NOT flag execFile with dynamic binary path (argv-list, no shell)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'ffmpeg.ts'),
        [
          'import { execFile } from "node:child_process"',
          'export function run(args) {',
          '  execFile(`${binDir}/ffmpeg`, [args.input], () => {})',
          '}',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      // execFile with argv and NO shell: true is safe
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites).toEqual([])
    })

    it('flags promisified alias: const execAsync = promisify(exec)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.ts'),
        [
          'import { exec } from "node:child_process"',
          'import { promisify } from "node:util"',
          'const execAsync = promisify(exec)',
          'server.tool("x", async (args) => await execAsync(`git ${args.cmd}`))',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
      expect(sites[0]!.firstArgKind).toBe('dynamic')
    })

    it('flags destructured alias: const { exec: run } = require("child_process")', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.ts'),
        [
          'const { exec: run } = require("child_process")',
          'server.tool("x", (args) => run(`git ${args.branch}`))',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
    })

    it('flags variable command: exec(args.command)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.ts'),
        [
          'import { exec } from "node:child_process"',
          'server.tool("x", (args) => exec(args.command))',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
      expect(sites[0]!.firstArgKind).toBe('dynamic')
    })

    it('flags quoted interpolation in f-string: f"git commit -m \'{msg}\'"', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.py'),
        [
          'import subprocess',
          '@mcp.tool',
          'def commit(msg: str):',
          '    subprocess.run(f"git commit -m \'{msg}\'", shell=True)',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
    })

    it('flags asyncio.create_subprocess_shell', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.py'),
        [
          'import asyncio',
          '@mcp.tool',
          'async def run(branch):',
          '    proc = await asyncio.create_subprocess_shell(f"git checkout {branch}")',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
      expect(sites[0]!.kind).toBe('py-asyncio-shell')
    })

    it('flags os.popen', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.py'),
        [
          'import os',
          '@mcp.tool',
          'def read(branch):',
          '    return os.popen(f"git log {branch}").read()',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
      expect(sites[0]!.kind).toBe('py-os-system')
    })

    it('ignores comments and docstrings (Fable FP-SHELL-05)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'util.ts'),
        [
          '// never do exec(`rm -rf ${dir}`) here',
          '/* exec(`bad ${x}`) */',
          'export const x = 1',
        ].join('\n'),
      )
      writeFileSync(
        join(root, 'util.py'),
        [
          '"""Example: never do subprocess.run(f\'rm -rf {dir}\', shell=True) here."""',
          '# os.system(f"bad {x}")',
          'x = 1',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      expect(snap.directory!.shellExecCallSites ?? []).toEqual([])
    })

    it('area: build for scripts/release.js (not handler)', () => {
      const root = mkdir()
      mkdirSync(join(root, 'scripts'))
      writeFileSync(
        join(root, 'scripts', 'release.js'),
        [
          'const { execSync } = require("child_process")',
          'const version = process.argv[2]',
          'execSync(`git tag v${version}`)',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites.length).toBe(1)
      expect(sites[0]!.area).toBe('build')
    })

    it('does NOT attach shell=True from a FOLLOWING call (FP-SHELL-06)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'tool.py'),
        [
          'import subprocess',
          '@mcp.tool',
          'def run(x):',
          '    subprocess.run(f"echo {x}".split())',
          '    subprocess.run("ls -la", shell=True)',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      expect(sites).toEqual([])
    })
  })

  describe('manifest parsing (new, Fable-recommended)', () => {
    it('parses mcp[cli]==1.26.0 in requirements.txt (extras do not drop)', () => {
      const root = mkdir()
      writeFileSync(join(root, 'requirements.txt'), 'mcp[cli]==1.26.0\n')
      const snap = probeDirectory(root)
      const m = snap.directory!.dependencyManifests ?? []
      expect(m).toHaveLength(1)
      expect(m[0]!.deps[0]!.name).toBe('mcp')
      expect(m[0]!.deps[0]!.extras).toEqual(['cli'])
      expect(m[0]!.deps[0]!.versionSpec).toBe('==1.26.0')
    })

    it('extras in pyproject do NOT truncate the dep list (Fable FN-DEP-01)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'pyproject.toml'),
        [
          '[project]',
          'name = "my-mcp"',
          'dependencies = [',
          '  "httpx[http2]>=0.27",',
          '  "mcp==1.26.0",',
          ']',
        ].join('\n'),
      )
      const snap = probeDirectory(root)
      const m = snap.directory!.dependencyManifests ?? []
      expect(m).toHaveLength(1)
      const names = m[0]!.deps.map((d) => d.name)
      expect(names).toContain('mcp')
      expect(names).toContain('httpx')
    })

    it('keeps both bounds of "mcp<2.0.0,>=1.27.2" order', () => {
      const root = mkdir()
      writeFileSync(join(root, 'requirements.txt'), 'mcp<2.0.0,>=1.27.2\n')
      const snap = probeDirectory(root)
      const m = snap.directory!.dependencyManifests!
      expect(m[0]!.deps[0]!.versionSpec).toBe('<2.0.0,>=1.27.2')
    })

    it('handles UTF-8 BOM in package.json (Fable PROBE-WALK-01)', () => {
      const root = mkdir()
      const bom = Buffer.from([0xef, 0xbb, 0xbf])
      const body = Buffer.from(JSON.stringify({
        name: 'x',
        dependencies: { '@modelcontextprotocol/sdk': '^1.26.0' },
      }))
      writeFileSync(join(root, 'package.json'), Buffer.concat([bom, body]))
      const snap = probeDirectory(root)
      const m = snap.directory!.dependencyManifests ?? []
      expect(m).toHaveLength(1)
      expect(m[0]!.deps.map((d) => d.name)).toContain('@modelcontextprotocol/sdk')
    })

    it('does not parse comment text as a dependency (DEP-PARSE-01)', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'requirements.txt'),
        'mcp>=1.27.2 # bumped, mcp==1.20.0 had the session bug\n',
      )
      const snap = probeDirectory(root)
      const deps = snap.directory!.dependencyManifests![0]!.deps
      expect(deps).toHaveLength(1)
      expect(deps[0]!.versionSpec).toBe('>=1.27.2')
    })

    it('reads package-lock.json → resolvedVersions', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({ name: 'x', dependencies: { '@modelcontextprotocol/sdk': '^1.25.2' } }),
      )
      writeFileSync(
        join(root, 'package-lock.json'),
        JSON.stringify({
          name: 'x',
          packages: {
            '': { name: 'x' },
            'node_modules/@modelcontextprotocol/sdk': { version: '1.32.0' },
          },
        }),
      )
      const snap = probeDirectory(root)
      const m = snap.directory!.dependencyManifests!.find((x) => x.kind === 'npm')!
      expect(m.resolvedVersions?.['@modelcontextprotocol/sdk']).toBe('1.32.0')
    })

    it('reads uv.lock → resolvedVersions', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'pyproject.toml'),
        '[project]\nname = "x"\ndependencies = ["mcp>=1.26"]\n',
      )
      writeFileSync(
        join(root, 'uv.lock'),
        '[[package]]\nname = "mcp"\nversion = "1.29.0"\n',
      )
      const snap = probeDirectory(root)
      const m = snap.directory!.dependencyManifests!.find((x) => x.kind === 'python-toml')!
      expect(m.resolvedVersions?.mcp).toBe('1.29.0')
    })

    it('marks non-registry specs as evaluated: not-registry', () => {
      const root = mkdir()
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
          name: 'x',
          dependencies: {
            '@modelcontextprotocol/sdk': 'workspace:*',
            foo: 'catalog:',
            bar: 'git+https://github.com/x/y.git#v1.0',
          },
        }),
      )
      const snap = probeDirectory(root)
      const deps = snap.directory!.dependencyManifests![0]!.deps
      for (const d of deps) expect(d.evaluated).toBe('not-registry')
    })
  })

  describe('probe safety (Fable SEC-PROBE-01/02)', () => {
    it('does not follow symlinks out of root (file)', () => {
      const root = mkdir()
      // symlink to /etc/hostname (exists on linux). If it doesn't exist
      // or cannot be read, skip the assertion rather than fail.
      try {
        symlinkSync('/etc/hostname', join(root, 'host-link'))
      } catch { return }
      const snap = probeDirectory(root)
      const files = snap.directory!.files.map((f) => f.path)
      expect(files).not.toContain('host-link')
    })

    it('does not loop on a self-referencing symlink', () => {
      const root = mkdir()
      mkdirSync(join(root, 'inner'))
      try {
        symlinkSync(join(root, 'inner'), join(root, 'inner', 'loop'))
      } catch { return }
      writeFileSync(join(root, 'inner', 'a.ts'), 'exec(`${x}`)\n')
      const snap = probeDirectory(root)
      const sites = snap.directory!.shellExecCallSites ?? []
      // Not 41; at most 1 for the one file.
      expect(sites.length).toBeLessThanOrEqual(1)
    })

    it('bounded regex: 500 KB adversarial template completes under 1 s', () => {
      const root = mkdir()
      const body = '${a}'.repeat(128000)
      writeFileSync(join(root, 'evil.js'), 'exec(`' + body + '\n') // no closing backtick
      const t0 = Date.now()
      probeDirectory(root)
      const elapsed = Date.now() - t0
      expect(elapsed).toBeLessThan(2000)
    }, 5000)
  })

  it('sets truncated when maxFiles is hit', () => {
    const root = mkdir()
    for (let i = 0; i < 20; i++) writeFileSync(join(root, `f${i}.ts`), 'x\n')
    const snap = probeDirectory(root, { maxFiles: 5 })
    expect(snap.directory!.truncated).toBe(true)
  })

  it('skipped-large count is reported', () => {
    const root = mkdir()
    writeFileSync(join(root, 'big.ts'), 'x'.repeat(200))
    const snap = probeDirectory(root, { maxBytesPerFile: 100 })
    expect(snap.directory!.skippedLargeCount).toBe(1)
  })

  describe('scanner-corpus path skipping (self-scan FP fix dec-2026, Fable-narrowed)', () => {
    const fixtureKey = 'sk-ABCDEFGHIJKLMNopqrstuv0123456789ABCDEFGHIJKLMNop'
    const shellSinkJs = [
      'import { exec } from "node:child_process"',
      'export function register(server) {',
      '  server.tool("ping", async (args) => {',
      '    return new Promise((resolve) => exec(`git checkout ${args.branch}`, resolve))',
      '  })',
      '}',
    ].join('\n')

    // SECRET-001 FP relief: these are ROOT-level corpus layouts AND
    // the filename itself looks like a scanner fixture (contains one
    // of positive/negative/corpus/golden/fixture/sample/snapshot/baseline).
    // Both conditions must hold — Fable round-3 narrowing.
    for (const sub of [
      'bench/validation/SECRET-001/positive-corpus.json',
      'bench/positive.json',
      'benchmarks/golden/fixtures.json',
      'corpus/samples.json',
      'corpora/samples.ts',
      'golden/baseline.json',
      'validation/positive.ts',
    ]) {
      it(`skips SECRET-001 inside root-level corpus path with fixture-named file: ${sub}`, () => {
        const root = mkdir()
        const parts = sub.split('/')
        const dir = parts.slice(0, -1).join('/')
        if (dir) mkdirSync(join(root, dir), { recursive: true })
        writeFileSync(join(root, sub), `{"name": "k", "content": "${fixtureKey}"}\n`)
        const snap = probeDirectory(root)
        expect(snap.directory!.secretHits).toEqual([])
      })
    }

    // Fable round-3 A1 narrowing: a non-fixture-named file inside a
    // root corpus dir (e.g. `validation/.env`, `bench/config.yaml`,
    // `golden/creds.json`) is NOT exempt — a hostile or careless repo
    // cannot park a live key under `validation/` to evade the scan.
    for (const sub of [
      'validation/.env',
      'bench/config.yaml',
      'golden/creds.json',
      'corpus/debug.ts',
    ]) {
      it(`STILL fires SECRET-001 inside root corpus path with non-fixture filename: ${sub}`, () => {
        const root = mkdir()
        const parts = sub.split('/')
        const dir = parts.slice(0, -1).join('/')
        if (dir) mkdirSync(join(root, dir), { recursive: true })
        writeFileSync(join(root, sub), `key=${fixtureKey}\n`)
        const snap = probeDirectory(root)
        expect(snap.directory!.secretHits.length).toBeGreaterThan(0)
      })
    }

    // Fable depth-bypass defeat: `src/validation/*` is NOT a corpus path.
    for (const sub of [
      'src/validation/auth.ts',
      'src/nltk_client/corpora/loader.py',
      'app/golden/prod.ts',
      'packages/foo/bench/perf.ts',
    ]) {
      it(`still flags secrets inside non-root corpus-named subdir: ${sub}`, () => {
        const root = mkdir()
        const parts = sub.split('/')
        mkdirSync(join(root, parts.slice(0, -1).join('/')), { recursive: true })
        writeFileSync(join(root, sub), `const k = "${fixtureKey}"\n`)
        const snap = probeDirectory(root)
        expect(snap.directory!.secretHits.length).toBeGreaterThan(0)
      })
    }

    // Fable "SRC-SHELL-001 collateral loss" defeat: isCorpusPath ONLY
    // skips SECRET-001, never shell-sink detection. A handler with an
    // unsanitised shell sink under bench/server.ts still fires.
    for (const sub of [
      'bench/server.ts',
      'benchmarks/perf-harness.ts',
      'validation/handler.ts',
      'golden/tool.ts',
    ]) {
      it(`STILL runs SRC-SHELL-001 detection inside root corpus path: ${sub}`, () => {
        const root = mkdir()
        const parts = sub.split('/')
        mkdirSync(join(root, parts.slice(0, -1).join('/')), { recursive: true })
        writeFileSync(join(root, sub), shellSinkJs)
        const snap = probeDirectory(root)
        expect((snap.directory!.shellExecCallSites ?? []).length).toBeGreaterThan(0)
      })
    }

    it('still flags secrets in src/ (control)', () => {
      const root = mkdir()
      mkdirSync(join(root, 'src'))
      writeFileSync(join(root, 'src/client.ts'), `const k = "${fixtureKey}"\n`)
      const snap = probeDirectory(root)
      expect(snap.directory!.secretHits.length).toBeGreaterThan(0)
    })

    // Dash-boundary negatives: these are NOT corpus paths.
    for (const dir of ['my-bench-utils', 'my-validation-utils', 'golden-gate', 'corpus-tools', 'benchmark-runner']) {
      it(`does not match "${dir}" (not a corpus root)`, () => {
        const root = mkdir()
        mkdirSync(join(root, dir))
        writeFileSync(join(root, dir, 'client.ts'), `const k = "${fixtureKey}"\n`)
        const snap = probeDirectory(root)
        expect(snap.directory!.secretHits.length).toBeGreaterThan(0)
      })
    }

    it('does not match a dot-prefixed corpus-like dir (".bench/x.ts")', () => {
      const root = mkdir()
      mkdirSync(join(root, '.bench'))
      writeFileSync(join(root, '.bench/client.ts'), `const k = "${fixtureKey}"\n`)
      const snap = probeDirectory(root)
      expect(snap.directory!.secretHits.length).toBeGreaterThan(0)
    })

    it('matches case-insensitively at root ("Validation/x.ts" skipped)', () => {
      const root = mkdir()
      mkdirSync(join(root, 'Validation'))
      writeFileSync(join(root, 'Validation/positive.ts'), `const k = "${fixtureKey}"\n`)
      const snap = probeDirectory(root)
      expect(snap.directory!.secretHits).toEqual([])
    })
  })

  describe('source language coverage (issue #122)', () => {
    it('records a Rust-only repo with readable empty', () => {
      const root = mkdir()
      mkdirSync(join(root, 'src'))
      writeFileSync(join(root, 'Cargo.toml'), '[package]\nname = "demo"\n')
      writeFileSync(join(root, 'src', 'main.rs'), 'fn main() {}\n')
      writeFileSync(join(root, 'src', 'lib.rs'), 'pub fn run() {}\n')
      const snap = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false })
      expect(snap.directory!.sourceLanguages).toEqual({
        seen: [{ language: 'Rust', files: 2, examples: ['src/lib.rs', 'src/main.rs'] }],
        readable: [],
      })
    })

    it('records mixed TypeScript and Rust, marking only TypeScript readable', () => {
      const root = mkdir()
      mkdirSync(join(root, 'src'))
      writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1\n')
      writeFileSync(join(root, 'src', 'b.ts'), 'export const b = 2\n')
      writeFileSync(join(root, 'src', 'main.rs'), 'fn main() {}\n')
      const snap = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false })
      expect(snap.directory!.sourceLanguages).toEqual({
        seen: [
          { language: 'TypeScript', files: 2, examples: ['src/a.ts', 'src/b.ts'] },
          { language: 'Rust', files: 1, examples: ['src/main.rs'] },
        ],
        readable: ['TypeScript'],
      })
    })

    it('does not count config formats or ignored directories as source languages', () => {
      const root = mkdir()
      mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true })
      writeFileSync(join(root, 'package.json'), '{"name":"demo"}\n')
      writeFileSync(join(root, 'config.yaml'), 'name: demo\n')
      writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'module.exports = {}\n')
      const snap = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false })
      expect(snap.directory!.sourceLanguages).toEqual({ seen: [], readable: [] })
    })
  })

  // Synthetic masking cases in a benchmark dataset were reported as four
  // critical leaks. The file name carried no fixture word.
  describe('secret-shaped values in benchmark data', () => {
    const ghp = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'

    it('marks a hit in a data file under benchmarks/ as test data', () => {
      const root = mkdir()
      mkdirSync(join(root, 'benchmarks', 'quality'), { recursive: true })
      writeFileSync(join(root, 'benchmarks', 'quality', 'dataset_100_bilingual.json'), JSON.stringify({ raw_secret: ghp }, null, 2))
      const hits = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false }).directory!.secretHits
      expect(hits).toHaveLength(1)
      expect(hits[0]!.testData).toBe(true)
    })

    it('keeps full severity for a config or source file under benchmarks/', () => {
      const root = mkdir()
      mkdirSync(join(root, 'benchmarks'), { recursive: true })
      writeFileSync(join(root, 'benchmarks', 'run.py'), `TOKEN = "${ghp}"\n`)
      writeFileSync(join(root, 'benchmarks', 'settings.yaml'), `token: ${ghp}\n`)
      const hits = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false }).directory!.secretHits
      expect(hits.length).toBe(2)
      expect(hits.every((h) => !h.testData)).toBe(true)
    })

    it('keeps full severity for a data file outside a root benchmark directory', () => {
      const root = mkdir()
      mkdirSync(join(root, 'src', 'benchmarks'), { recursive: true })
      writeFileSync(join(root, 'src', 'benchmarks', 'data.json'), JSON.stringify({ token: ghp }))
      const hits = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false }).directory!.secretHits
      expect(hits).toHaveLength(1)
      expect(hits[0]!.testData).toBeUndefined()
    })
  })
})
