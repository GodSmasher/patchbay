import { describe, expect, it } from 'vitest'
import { srcGitSecret001 } from './src-git-secret-001'
import { dirSnap } from './test-helpers'
import type { GitHistorySecretHit, GitHistoryScanInfo } from '../types'

function hit(overrides: Partial<GitHistorySecretHit> = {}): GitHistorySecretHit {
  return {
    pattern: 'openai-key',
    sample: 'sk-proj-…(56ch)',
    firstCommit: 'abc1234567890abcdef1234567890abcdef12345',
    firstAuthor: 'alice',
    firstDate: '2025-08-01T12:00:00Z',
    firstSubject: 'wire openai',
    lastCommit: 'def4567890abcdef1234567890abcdef12345678',
    lastDate: '2025-08-15T12:00:00Z',
    path: 'src/config.ts',
    commitCount: 2,
    stillPresentInHead: false,
    ...overrides,
  }
}

function info(overrides: Partial<GitHistoryScanInfo> = {}): GitHistoryScanInfo {
  return {
    commitsWalked: 42,
    bytesScanned: 12345,
    truncated: false,
    ...overrides,
  }
}

describe('srcGitSecret001 — SRC-GIT-SECRET-001', () => {
  it('silent when the scan did not run (no .git/)', () => {
    expect(srcGitSecret001.run(dirSnap())).toEqual([])
  })

  it('silent when snapshot kind is not directory', () => {
    expect(
      srcGitSecret001.run({ kind: 'remote-url', target: 'https://x', capturedAt: '' } as any),
    ).toEqual([])
  })

  it('silent when scan ran but found nothing (clean repo)', () => {
    expect(
      srcGitSecret001.run(
        dirSnap({ gitHistorySecretHits: [], gitHistoryScan: info() }),
      ),
    ).toEqual([])
  })

  it('high severity when the key is only in history (removed from HEAD)', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [hit({ stillPresentInHead: false })],
        gitHistoryScan: info(),
      }),
    )
    expect(out).toHaveLength(1)
    expect(out[0]!.severity).toBe('high')
    expect(out[0]!.title).toContain('openai-key')
    expect(out[0]!.evidence).toContain('removed from HEAD')
    expect(out[0]!.fix).toContain('compromised')
  })

  it('critical severity when the key is still present in HEAD', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [hit({ stillPresentInHead: true })],
        gitHistoryScan: info(),
      }),
    )
    expect(out).toHaveLength(1)
    expect(out[0]!.severity).toBe('critical')
    expect(out[0]!.title).toContain('still in HEAD')
    expect(out[0]!.evidence).toContain('still present')
    expect(out[0]!.fix).toContain('filter-repo')
  })

  it('redacted sample is included, raw secret is not', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [hit({ sample: 'sk-proj-…(56ch)' })],
        gitHistoryScan: info(),
      }),
    )
    expect(out[0]!.evidence).toContain('sk-proj-…(56ch)')
    expect(out[0]!.evidence).not.toMatch(/sk-proj-[A-Za-z0-9]{40,}/)
  })

  it('sorts critical (HEAD) hits before history-only ones', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [
          hit({ pattern: 'aws-access-key', stillPresentInHead: false, sample: 'AKIA1234…(20ch)' }),
          hit({ pattern: 'github-token', stillPresentInHead: true, sample: 'ghp_abcd…(40ch)' }),
        ],
        gitHistoryScan: info(),
      }),
    )
    const findings = out.filter((o) => o.severity !== 'info')
    expect(findings[0]!.severity).toBe('critical')
    expect(findings[1]!.severity).toBe('high')
  })

  it('surfaces an info note when the walk was truncated', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [hit()],
        gitHistoryScan: info({ truncated: true, note: 'stopped at max findings (100)' }),
      }),
    )
    const notes = out.filter((o) => o.severity === 'info')
    expect(notes).toHaveLength(1)
    expect(notes[0]!.title).toContain('truncated')
    expect(notes[0]!.evidence).toContain('stopped at max findings')
  })

  it('does NOT surface the truncation note once 100 findings are already reported', () => {
    const many: GitHistorySecretHit[] = Array.from({ length: 100 }, (_, i) =>
      hit({ sample: `sk-proj-…(${40 + i}ch)`, firstCommit: `${i}`.padStart(40, 'a') }),
    )
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: many,
        gitHistoryScan: info({ truncated: true }),
      }),
    )
    expect(out).toHaveLength(100)
    expect(out.find((o) => o.severity === 'info')).toBeUndefined()
  })

  it('date window formatted as YYYY-MM-DD → YYYY-MM-DD (<N>d) when first ≠ last', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [
          hit({ firstDate: '2025-08-01T12:00:00Z', lastDate: '2025-08-15T12:00:00Z' }),
        ],
        gitHistoryScan: info(),
      }),
    )
    expect(out[0]!.evidence).toMatch(/2025-08-01 → 2025-08-15 \(14d\)/)
  })

  it('single-date rendering when first == last (one-commit introduction)', () => {
    const out = srcGitSecret001.run(
      dirSnap({
        gitHistorySecretHits: [
          hit({
            firstDate: '2025-08-01T12:00:00Z',
            lastDate: '2025-08-01T12:00:00Z',
            commitCount: 1,
          }),
        ],
        gitHistoryScan: info(),
      }),
    )
    expect(out[0]!.evidence).toContain('2025-08-01')
    expect(out[0]!.evidence).not.toContain('→')
  })
})
