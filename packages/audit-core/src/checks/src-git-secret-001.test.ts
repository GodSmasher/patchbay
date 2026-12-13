import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { srcGitSecret001 } from './src-git-secret-001'

function dirSnapshot(hits: NonNullable<TargetSnapshot['directory']>['gitHistorySecretHits']): TargetSnapshot {
  return {
    kind: 'directory',
    target: '/srv/mcp',
    capturedAt: '2026-12-13T00:00:00Z',
    directory: {
      root: '/srv/mcp',
      files: [],
      secretHits: [],
      envVarsUsed: [],
      secretEnvVarsUsed: [],
      hasRefreshTokenPath: false,
      gitHistorySecretHits: hits,
    },
  }
}

describe('SRC-GIT-SECRET-001', () => {
  it('returns nothing when there are no history hits', () => {
    expect(srcGitSecret001.run(dirSnapshot(undefined))).toEqual([])
    expect(srcGitSecret001.run(dirSnapshot([]))).toEqual([])
  })

  it('emits one critical finding per git-history hit', () => {
    const hits = [
      {
        commit: 'a'.repeat(40),
        committedAt: '2026-11-04T10:00:00Z',
        authorEmail: 'leaker@example.com',
        path: 'server.ts',
        line: 12,
        pattern: 'openai-key',
        match: 'sk-' + 'X'.repeat(46),
      },
    ]
    const out = srcGitSecret001.run(dirSnapshot(hits))
    expect(out).toHaveLength(1)
    expect(out[0]!.id).toBe('SRC-GIT-SECRET-001')
    expect(out[0]!.severity).toBe('critical')
    expect(out[0]!.confidence).toBe('high')
    expect(out[0]!.title).toContain('server.ts@aaaaaaa')
    expect(out[0]!.evidence).toContain('openai-key')
    expect(out[0]!.evidence).toContain('aaaaaaa (2026-11-04T10:00:00Z')
    expect(out[0]!.evidence).toContain('l***r@example.com')
    // Token itself must be redacted, not surfaced.
    expect(out[0]!.evidence).not.toContain('X'.repeat(46))
    expect(out[0]!.evidence).toMatch(/sk-X…XX/)
    expect(out[0]!.fix).toContain('filter-repo')
    expect(out[0]!.fix).toContain('Rotate')
  })

  it('redacts a short secret as ***', () => {
    const hits = [
      {
        commit: 'b'.repeat(40),
        committedAt: '2026-11-05T10:00:00Z',
        path: 'tiny.ts',
        line: 1,
        pattern: 'generic-hex-secret',
        match: 'short',
      },
    ]
    const out = srcGitSecret001.run(dirSnapshot(hits))
    expect(out[0]!.evidence).toContain('***')
    expect(out[0]!.evidence).not.toContain('short')
  })

  it('handles a commit with no author email gracefully', () => {
    const hits = [
      {
        commit: 'c'.repeat(40),
        committedAt: '2026-11-05T10:00:00Z',
        path: 'x.ts',
        line: 1,
        pattern: 'openai-key',
        match: 'sk-' + 'Y'.repeat(46),
      },
    ]
    const out = srcGitSecret001.run(dirSnapshot(hits))
    expect(out[0]!.evidence).not.toContain(' by ')
    expect(out[0]!.evidence).toContain('ccccccc')
  })
})
