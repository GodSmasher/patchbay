import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { srcDrift001 } from './src-drift-001'

function dirSnapshot(
  hits?: NonNullable<TargetSnapshot['directory']>['manifestDriftHits'],
  missing?: NonNullable<TargetSnapshot['directory']>['manifestLockfileMissing'],
): TargetSnapshot {
  return {
    kind: 'directory',
    target: '/srv/mcp',
    capturedAt: '2026-12-14T00:00:00Z',
    directory: {
      root: '/srv/mcp',
      files: [],
      secretHits: [],
      envVarsUsed: [],
      secretEnvVarsUsed: [],
      hasRefreshTokenPath: false,
      manifestDriftHits: hits,
      manifestLockfileMissing: missing,
    },
  }
}

describe('SRC-DRIFT-001', () => {
  it('returns nothing when there is no drift and no missing lockfile', () => {
    expect(srcDrift001.run(dirSnapshot(undefined, undefined))).toEqual([])
  })

  it('emits medium per-commit drift finding', () => {
    const hits = [{
      commit: 'c'.repeat(40),
      committedAt: '2026-12-13T10:00:00Z',
      authorEmail: 'drifter@example.com',
      manifestPath: 'package.json',
      manifestKind: 'npm' as const,
      expectedLockfile: 'package-lock.json | pnpm-lock.yaml | yarn.lock | bun.lock',
      reason: 'manifest-without-lockfile-update' as const,
    }]
    const out = srcDrift001.run(dirSnapshot(hits))
    expect(out).toHaveLength(1)
    expect(out[0]!.severity).toBe('medium')
    expect(out[0]!.confidence).toBe('high')
    expect(out[0]!.title).toContain('package.json @ccccccc')
    expect(out[0]!.evidence).toContain('ccccccc')
    expect(out[0]!.evidence).toContain('d***r@example.com')
    expect(out[0]!.evidence).toContain('package-lock.json')
    expect(out[0]!.fix).toContain('amend commit ccccccc')
  })

  it('emits low missing-lockfile finding for each ecosystem', () => {
    const missing = [
      { ecosystem: 'npm' as const, manifestPath: 'package.json' },
      { ecosystem: 'python' as const, manifestPath: 'pyproject.toml' },
      { ecosystem: 'cargo' as const, manifestPath: 'Cargo.toml' },
    ]
    const out = srcDrift001.run(dirSnapshot(undefined, missing))
    expect(out).toHaveLength(3)
    for (const f of out) {
      expect(f.severity).toBe('low')
      expect(f.confidence).toBe('high')
    }
    expect(out.map((f) => f.title).sort()).toEqual([
      'No lockfile for cargo (Cargo.toml)',
      'No lockfile for npm (package.json)',
      'No lockfile for python (pyproject.toml)',
    ])
    const cargo = out.find((f) => f.title.includes('cargo'))!
    expect(cargo.evidence).toContain('binary crate')
    expect(cargo.fix).toContain('cargo generate-lockfile')
  })

  it('combines drift hits and missing-lockfile entries', () => {
    const hits = [{
      commit: 'a'.repeat(40),
      committedAt: '2026-12-01T00:00:00Z',
      manifestPath: 'pyproject.toml',
      manifestKind: 'python-toml' as const,
      expectedLockfile: 'poetry.lock | uv.lock | pdm.lock',
      reason: 'manifest-without-lockfile-update' as const,
    }]
    const missing = [{ ecosystem: 'npm' as const, manifestPath: 'package.json' }]
    const out = srcDrift001.run(dirSnapshot(hits, missing))
    expect(out).toHaveLength(2)
    expect(out.find((f) => f.severity === 'medium')).toBeDefined()
    expect(out.find((f) => f.severity === 'low')).toBeDefined()
  })

  it('omits the "by" clause when authorEmail is missing', () => {
    const hits = [{
      commit: 'b'.repeat(40),
      committedAt: '2026-12-01T00:00:00Z',
      manifestPath: 'package.json',
      manifestKind: 'npm' as const,
      expectedLockfile: 'package-lock.json | pnpm-lock.yaml | yarn.lock | bun.lock',
      reason: 'manifest-without-lockfile-update' as const,
    }]
    const out = srcDrift001.run(dirSnapshot(hits))
    expect(out[0]!.evidence).not.toContain(' by ')
  })

  it('does not ask for a lockfile in example, sample, template or CI folders', () => {
    const miss = (manifestPath: string) => ({ ecosystem: 'python' as const, manifestPath })
    const paths = ['samples/mcp-integration-with-kb/pyproject.toml', 'examples/clients/simple-auth-client/pyproject.toml', '.github/agentic/pyproject.toml', 'packages/server/examples/basic/package.json', 'docs/requirements.txt']
    expect(srcDrift001.run(dirSnapshot(undefined, paths.map(miss) as never))).toEqual([])
    // The server itself still gets the finding, also in a workspace package.
    const real = srcDrift001.run(dirSnapshot(undefined, [miss('pyproject.toml'), miss('packages/server/pyproject.toml'), miss('src/sampler/pyproject.toml')] as never))
    expect(real.map((f) => f.severity)).toEqual(['low', 'low', 'low'])
  })
})
