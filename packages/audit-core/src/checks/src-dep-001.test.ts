import { describe, expect, it } from 'vitest'
import { srcDep001 } from './src-dep-001'
import { dirSnap } from './test-helpers'

describe('srcDep001', () => {
  it('fires on a pinned-exact vulnerable mcp python version', () => {
    const snap = dirSnap({
      dependencyManifests: [{
        path: 'pyproject.toml',
        kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '==1.26.0' }],
      }],
    })
    const out = srcDep001.run(snap)
    expect(out).toHaveLength(1)
    expect(out[0]!.id).toBe('SRC-DEP-001')
    expect(out[0]!.severity).toBe('high')
    expect(out[0]!.title).toContain('CVE-2026-52869')
  })

  it('fires on a caret-range that includes a vulnerable mcp python version', () => {
    const snap = dirSnap({
      dependencyManifests: [{
        path: 'pyproject.toml',
        kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '^1.20.0' }],
      }],
    })
    const out = srcDep001.run(snap)
    expect(out).toHaveLength(1)
  })

  it('does NOT fire on mcp >= 1.27.2', () => {
    const snap = dirSnap({
      dependencyManifests: [{
        path: 'pyproject.toml',
        kind: 'python-toml',
        deps: [{ name: 'mcp', versionSpec: '==1.27.2' }],
      }],
    })
    expect(srcDep001.run(snap)).toEqual([])
  })

  it('fires on @modelcontextprotocol/sdk ^1.20.0 (within vuln window)', () => {
    const snap = dirSnap({
      dependencyManifests: [{
        path: 'package.json',
        kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.20.0' }],
      }],
    })
    const out = srcDep001.run(snap)
    expect(out).toHaveLength(1)
    expect(out[0]!.title).toContain('CVE-2026-25536')
  })

  it('does NOT fire on @modelcontextprotocol/sdk ^1.26.0', () => {
    const snap = dirSnap({
      dependencyManifests: [{
        path: 'package.json',
        kind: 'npm',
        deps: [{ name: '@modelcontextprotocol/sdk', versionSpec: '^1.26.0' }],
      }],
    })
    expect(srcDep001.run(snap)).toEqual([])
  })

  it('does not fire on a remote-url snapshot', () => {
    const base = dirSnap({})
    const remote = { ...base, kind: 'remote-url' as const }
    expect(srcDep001.run(remote)).toEqual([])
  })
})
