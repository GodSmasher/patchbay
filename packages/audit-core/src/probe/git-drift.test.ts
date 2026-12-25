import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { manifestDeclaresDependencies, probeGitDrift } from './git-drift'

function mkRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'patchbay-git-drift-'))
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' }
  execFileSync('git', ['-C', root, 'init', '-q', '-b', 'main'], { env })
  execFileSync('git', ['-C', root, 'config', 'user.email', 'test@example.com'], { env })
  execFileSync('git', ['-C', root, 'config', 'user.name', 'Test'], { env })
  execFileSync('git', ['-C', root, 'config', 'commit.gpgsign', 'false'], { env })
  return root
}

function commit(root: string, message: string): string {
  execFileSync('git', ['-C', root, 'add', '-A'])
  execFileSync('git', ['-C', root, 'commit', '-q', '-m', message, '--no-gpg-sign'])
  return execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
}

describe('probeGitDrift', () => {
  it('flags npm: manifest change without matching lockfile update', () => {
    const root = mkRepo()
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { foo: '^1.0.0' } }, null, 2))
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'x', version: '0', lockfileVersion: 3 }, null, 2))
    commit(root, 'initial')
    // Only edit the manifest — the drift case.
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { foo: '^2.0.0' } }, null, 2))
    const drift = commit(root, 'bump foo without lockfile')

    const res = probeGitDrift(root)
    expect(res.manifestDriftHits).toBeDefined()
    expect(res.manifestDriftHits!.length).toBe(1)
    expect(res.manifestDriftHits![0]!.commit).toBe(drift)
    expect(res.manifestDriftHits![0]!.manifestPath).toBe('package.json')
    expect(res.manifestDriftHits![0]!.manifestKind).toBe('npm')
    expect(res.manifestLockfileMissing).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  it('does not flag when manifest + lockfile change together', () => {
    const root = mkRepo()
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { foo: '^1.0.0' } }, null, 2))
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'x', lockfileVersion: 3 }, null, 2))
    commit(root, 'initial')
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { foo: '^2.0.0' } }, null, 2))
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'x', lockfileVersion: 3, bumped: true }, null, 2))
    commit(root, 'bump foo with lockfile')

    const res = probeGitDrift(root)
    expect(res.manifestDriftHits ?? []).toEqual([])
    rmSync(root, { recursive: true, force: true })
  })

  it('accepts a monorepo lockfile at the repo root with manifest in a subdir', () => {
    const root = mkRepo()
    mkdirSync(join(root, 'apps/web'), { recursive: true })
    writeFileSync(join(root, 'apps/web/package.json'), JSON.stringify({ dependencies: { bar: '^1' } }, null, 2))
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n')
    commit(root, 'initial')
    writeFileSync(join(root, 'apps/web/package.json'), JSON.stringify({ dependencies: { bar: '^2' } }, null, 2))
    writeFileSync(join(root, 'pnpm-lock.yaml'), 'lockfileVersion: "9.0"\n# bar bumped\n')
    commit(root, 'bump bar with root lockfile')

    const res = probeGitDrift(root)
    expect(res.manifestDriftHits ?? []).toEqual([])
    rmSync(root, { recursive: true, force: true })
  })

  it('reports missing lockfile once per ecosystem at HEAD', () => {
    const root = mkRepo()
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { foo: '^1.0.0' } }, null, 2))
    writeFileSync(join(root, 'pyproject.toml'), '[project]\nname = "x"\ndependencies = ["httpx>=0.27"]\n')
    commit(root, 'initial no lockfiles')

    const res = probeGitDrift(root)
    expect(res.manifestLockfileMissing).toBeDefined()
    const ecosystems = res.manifestLockfileMissing!.map((m) => m.ecosystem).sort()
    expect(ecosystems).toEqual(['npm', 'python'])
    // No per-commit drift gate fires when the ecosystem has no lockfile.
    expect(res.manifestDriftHits).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  it('does not report a missing lockfile when no manifest declares a dependency', () => {
    const root = mkRepo()
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'x', scripts: { build: 'tsc' }, dependencies: {} }, null, 2))
    writeFileSync(join(root, 'pyproject.toml'), '[project]\nname = "x"\ndependencies = []\n\n[tool.ruff]\nselect = ["E", "F"]\n')
    commit(root, 'manifests without dependencies')

    const res = probeGitDrift(root)
    expect(res.manifestLockfileMissing).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  it('names the manifest that declares dependencies, not an empty one before it', () => {
    const root = mkRepo()
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'root', private: true }, null, 2))
    mkdirSync(join(root, 'server'), { recursive: true })
    writeFileSync(join(root, 'server', 'package.json'), JSON.stringify({ dependencies: { express: '^4.19.0' } }, null, 2))
    commit(root, 'workspace root without dependencies')

    const res = probeGitDrift(root)
    expect(res.manifestLockfileMissing).toEqual([{ ecosystem: 'npm', manifestPath: 'server/package.json' }])
    rmSync(root, { recursive: true, force: true })
  })

  it('returns nothing for a repo with no .git', () => {
    const root = mkdtempSync(join(tmpdir(), 'patchbay-drift-nogit-'))
    writeFileSync(join(root, 'package.json'), '{}')
    const res = probeGitDrift(root)
    expect(res).toEqual({})
    rmSync(root, { recursive: true, force: true })
  })

  it('caps drift hits via maxHits', () => {
    const root = mkRepo()
    writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: {} }, null, 2))
    writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ name: 'x', lockfileVersion: 3 }, null, 2))
    commit(root, 'initial')
    for (let i = 0; i < 5; i++) {
      writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies: { foo: `^${i + 1}` } }, null, 2))
      commit(root, `drift ${i}`)
    }
    const res = probeGitDrift(root, { maxHits: 2 })
    expect(res.manifestDriftHits?.length).toBe(2)
    rmSync(root, { recursive: true, force: true })
  })
})

describe('manifestDeclaresDependencies', () => {
  it('reads package.json dependency blocks', () => {
    expect(manifestDeclaresDependencies('package.json', '{"name":"x"}')).toBe(false)
    expect(manifestDeclaresDependencies('package.json', '{"devDependencies":{}}')).toBe(false)
    expect(manifestDeclaresDependencies('package.json', '{"devDependencies":{"vitest":"^2.0.0"}}')).toBe(true)
    // A manifest that cannot be parsed never hides a finding.
    expect(manifestDeclaresDependencies('package.json', '{ not json')).toBe(true)
  })

  it('reads pyproject.toml in PEP 621 and Poetry form', () => {
    expect(manifestDeclaresDependencies('pyproject.toml', '[project]\nname = "x"\n')).toBe(false)
    expect(manifestDeclaresDependencies('pyproject.toml', '[tool.ruff]\nselect = ["E"]\n')).toBe(false)
    expect(manifestDeclaresDependencies('pyproject.toml', '[build-system]\nrequires = ["hatchling"]\n')).toBe(false)
    expect(
      manifestDeclaresDependencies('pyproject.toml', '[project]\ndependencies = [\n  "uvicorn[standard]>=0.30",\n]\n'),
    ).toBe(true)
    expect(
      manifestDeclaresDependencies('pyproject.toml', '[project.optional-dependencies]\ndev = ["pytest"]\n'),
    ).toBe(true)
    expect(manifestDeclaresDependencies('pyproject.toml', '[dependency-groups]\ndev = ["pytest"]\n')).toBe(true)
    expect(
      manifestDeclaresDependencies('pyproject.toml', '[tool.poetry.dependencies]\npython = "^3.11"\n'),
    ).toBe(false)
    expect(
      manifestDeclaresDependencies('pyproject.toml', '[tool.poetry.dependencies]\npython = "^3.11"\nhttpx = "^0.27"\n'),
    ).toBe(true)
  })

  it('reads requirements files and Pipfiles', () => {
    expect(manifestDeclaresDependencies('requirements.txt', '# nothing yet\n\n')).toBe(false)
    expect(manifestDeclaresDependencies('requirements-dev.txt', 'pytest==8.2.0\n')).toBe(true)
    expect(manifestDeclaresDependencies('Pipfile', '[[source]]\nurl = "https://pypi.org/simple"\n\n[packages]\n')).toBe(false)
    expect(manifestDeclaresDependencies('Pipfile', '[packages]\nrequests = "*"\n')).toBe(true)
  })
})
