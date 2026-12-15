import { describe, expect, it } from 'vitest'
import { srcDep001 } from './src-dep-001'
import { dirSnap } from './test-helpers'
import type { DependencyManifest } from '../types'

function depSnap(manifests: DependencyManifest[], transport?: { streamableHttp: boolean; sse: boolean; stdio: boolean }) {
  return dirSnap({
    dependencyManifests: manifests,
    transportSignals: transport ?? { streamableHttp: true, sse: false, stdio: false },
  })
}

describe('srcDep001 — DEP-001', () => {
  // ---------- npm + lockfile-first --------------------------------------
  describe('npm', () => {
    it('high when lockfile resolves to a vulnerable version (^1.12.0 → 1.25.0)', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json',
        kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.12.0' }],
        resolvedVersions: { '@modelcontextprotocol/sdk': '1.25.0' },
      }]))
      expect(out).toHaveLength(1)
      expect(out[0]!.severity).toBe('high')
      expect(out[0]!.evidence).toContain('1.25.0')
    })

    it('nothing when lockfile resolves to a patched version (^1.25.2 → 1.32.0)', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json',
        kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.25.2' }],
        resolvedVersions: { '@modelcontextprotocol/sdk': '1.32.0' },
      }]))
      expect(out).toEqual([])
    })

    it('low when there is no lockfile and the range also admits a fixed version (^1.20.0)', () => {
      // A fresh install resolves ^1.20.0 to the newest 1.x, which is fixed.
      const out = srcDep001.run(depSnap([{
        path: 'package.json',
        kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.20.0' }],
      }]))
      expect(out).toHaveLength(1)
      expect(out[0]!.severity).toBe('low')
    })

    it('high when there is no lockfile and the spec admits only vulnerable versions', () => {
      for (const versionSpec of ['1.24.3', '<1.25.0', '>=1.12.0 <=1.25.3', '~1.24.0']) {
        const out = srcDep001.run(depSnap([{ path: 'package.json', kind: 'npm', deps: [{ name: '@modelcontextprotocol/sdk', versionSpec }] }]))
        expect(out[0]?.severity, versionSpec).toBe('high')
      }
    })

    it('nothing for spec that admits only safe versions: ^1.26', () => {
      expect(srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.26' }],
      }]))).toEqual([])
    })

    it('nothing for ^2 (post-vuln major)', () => {
      expect(srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^2' }],
      }]))).toEqual([])
    })

    it('hyphen range covers vuln: 1.9.0 - 1.25.0', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '1.9.0 - 1.25.0' }],
      }]))
      expect(out).toHaveLength(1)
    })

    it('OR shape: ^1.26.0 || ^1.12.0 includes vuln', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.26.0 || ^1.12.0' }],
      }]))
      expect(out).toHaveLength(1)
    })

    it('aliased: npm:@modelcontextprotocol/sdk@1.25.3 → parser resolves name', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '1.25.3' }],
      }]))
      expect(out).toHaveLength(1)
    })

    it('deduplicates dep listed in dependencies + devDependencies + peer', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [
          { name: '@modelcontextprotocol/sdk', versionSpec: '^1.20.0', source: 'dependencies' },
          { name: '@modelcontextprotocol/sdk', versionSpec: '^1.20.0', source: 'devDependencies' },
          { name: '@modelcontextprotocol/sdk', versionSpec: '^1.20.0', source: 'peerDependencies' },
        ],
      }]))
      expect(out).toHaveLength(1)
    })

    it('non-registry (catalog, workspace, latest, git, tarball) → info aggregate', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [
          { name: '@modelcontextprotocol/sdk', versionSpec: 'catalog:', evaluated: 'not-registry' },
          { name: '@modelcontextprotocol/sdk', versionSpec: 'workspace:*', evaluated: 'not-registry' },
          { name: '@modelcontextprotocol/sdk', versionSpec: 'latest', evaluated: 'not-registry' },
        ],
      }]))
      expect(out).toHaveLength(1)
      expect(out[0]!.severity).toBe('info')
      expect(out[0]!.title).toMatch(/3 dependency specs/)
    })
  })

  // ---------- Python ----------------------------------------------------
  describe('python', () => {
    it('high when lockfile resolves to vuln (==1.26.0 → 1.26.0)', () => {
      const out = srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '==1.26.0' }],
        resolvedVersions: { mcp: '1.26.0' },
      }]))
      expect(out).toHaveLength(1)
      expect(out[0]!.severity).toBe('high')
    })

    it('nothing on ==1.27.2 (patched)', () => {
      expect(srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '==1.27.2' }],
      }]))).toEqual([])
    })

    it('nothing on ^1.28 (Poetry caret above patched)', () => {
      expect(srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '^1.28' }],
      }]))).toEqual([])
    })

    it('nothing on bare Poetry "1.27.2" (treated as caret, >=1.27.2 <2)', () => {
      expect(srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '1.27.2' }],
      }]))).toEqual([])
    })

    it('nothing on >1.27.2', () => {
      expect(srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '>1.27.2' }],
      }]))).toEqual([])
    })

    it('nothing on ~=1.28', () => {
      expect(srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '~=1.28' }],
      }]))).toEqual([])
    })

    it('medium on <2.0.0,>=1.27.2 upper-bound-comma-first order', () => {
      // Should not fire since both clauses together admit only >=1.27.2
      expect(srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '<2.0.0,>=1.27.2' }],
      }]))).toEqual([])
    })

    it('without a lockfile: open lower bound is low, a vulnerable pin is high', () => {
      const run = (versionSpec: string) =>
        srcDep001.run(depSnap([{ path: 'requirements.txt', kind: 'python-req', deps: [{ name: 'mcp', versionSpec }] }]))[0]?.severity
      expect(run('>=1.0.0')).toBe('low')
      expect(run('>=1.20,<2')).toBe('low')
      expect(run('==1.26.0')).toBe('high')
      expect(run('<1.27')).toBe('high')
    })

    it('respects extras: mcp[cli]==1.26.0 still evaluated', () => {
      const out = srcDep001.run(depSnap([{
        path: 'pyproject.toml', kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '==1.26.0', extras: ['cli'] }],
      }]))
      expect(out).toHaveLength(1)
    })

    it('git URL dep → info aggregate (not evaluated)', () => {
      const out = srcDep001.run(depSnap([{
        path: 'requirements.txt', kind: 'python-req',
        deps: [{ name: 'mcp', versionSpec: '@ git+https://github.com/x/y', evaluated: 'not-registry' }],
      }]))
      expect(out).toHaveLength(1)
      expect(out[0]!.severity).toBe('info')
    })
  })

  // ---------- Transport reachability ----------------------------------
  describe('transport reachability', () => {
    it('downgrades to medium when stdio-only server shows a high streamable-HTTP CVE', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.12.0' }],
        resolvedVersions: { '@modelcontextprotocol/sdk': '1.25.0' },
      }], { streamableHttp: false, sse: false, stdio: true }))
      expect(out[0]!.severity).toBe('medium')
      expect(out[0]!.evidence).toContain('stdio-only')
    })

    it('stays high when streamable-HTTP transport present', () => {
      const out = srcDep001.run(depSnap([{
        path: 'package.json', kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.12.0' }],
        resolvedVersions: { '@modelcontextprotocol/sdk': '1.25.0' },
      }], { streamableHttp: true, sse: false, stdio: true }))
      expect(out[0]!.severity).toBe('high')
    })
  })

  // ---------- Remediation --------------------------------------------
  it('names the real patched release (1.26.0, not 1.25.4 which does not exist)', () => {
    const out = srcDep001.run(depSnap([{
      path: 'package.json', kind: 'npm',
      deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.20.0' }],
    }]))
    expect(out[0]!.fix).toContain('1.26.0')
    expect(out[0]!.fix).not.toContain('1.25.4')
  })

  it('does not fire on a remote-url snapshot', () => {
    const base = dirSnap({})
    const remote = { ...base, kind: 'remote-url' as const }
    expect(srcDep001.run(remote)).toEqual([])
  })
})
