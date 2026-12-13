import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probeGitHistory } from './git-history'

function mkRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'patchbay-git-history-'))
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

describe('probeGitHistory', () => {
  it('returns no-git-dir when the path has no .git', () => {
    const root = mkdtempSync(join(tmpdir(), 'patchbay-git-nogit-'))
    const res = probeGitHistory(root, [])
    expect(res.gitHistoryProbe?.outcome).toBe('no-git-dir')
    expect(res.gitHistorySecretHits).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  it('finds an openai-shaped secret that was committed then removed', () => {
    const root = mkRepo()
    // Mix numeric + alpha so the EXAMPLE_PATTERNS repeat filter
    // (`/aaaaaa/i`, `/bbbbbb/i`, `/000000/i`) can't downgrade this to
    // placeholder. sk-<44 base62 chars> is the real OpenAI shape.
    const realToken = 'sk-R91X7cMqBvT4aPzUHnD6kWy08iLfJpGeOqS3Y5gAzKlRC2'
    writeFileSync(join(root, 'config.ts'), `export const OPENAI = "${realToken}"\n`)
    const addSha = commit(root, 'add key')
    // Remove the secret in a follow-up commit (still in history).
    writeFileSync(join(root, 'config.ts'), 'export const OPENAI = process.env.OPENAI_API_KEY\n')
    commit(root, 'move to env')

    const res = probeGitHistory(root, [])
    expect(res.gitHistoryProbe?.outcome).toMatch(/^probed|truncated$/)
    expect(res.gitHistorySecretHits).toBeDefined()
    const hit = res.gitHistorySecretHits!.find((h) => h.pattern === 'openai-key')
    expect(hit).toBeDefined()
    expect(hit!.path).toBe('config.ts')
    expect(hit!.commit).toBe(addSha)
    expect(hit!.match).toBe(realToken)
    expect(hit!.authorEmail).toBe('test@example.com')
    expect(hit!.committedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/) // ISO 8601
    rmSync(root, { recursive: true, force: true })
  })

  it('dedupes against current-tree hits so SECRET-001 does not double-report', () => {
    const root = mkRepo()
    const token = 'sk-T82Zq1cVdBrMnEoXuGhWy04iLfJpGaDeQrS5Y9gUzK3PC7'
    writeFileSync(join(root, 'client.py'), `OPENAI = "${token}"\n`)
    commit(root, 'add live leak')
    // Pass the current-tree hit so the history probe skips its own copy.
    const res = probeGitHistory(root, [{ path: 'client.py', line: 1, pattern: 'openai-key', match: token }])
    expect(res.gitHistorySecretHits?.some((h) => h.match === token)).not.toBe(true)
    rmSync(root, { recursive: true, force: true })
  })

  it('skips example / placeholder tokens', () => {
    const root = mkRepo()
    const placeholder = 'sk-' + 'example'.padEnd(46, 'x')
    writeFileSync(join(root, 'README.md'), 'nothing')
    writeFileSync(join(root, '.env.sample'), `OPENAI_API_KEY=${placeholder}\n`)
    commit(root, 'add example env')
    const res = probeGitHistory(root, [])
    // .env.sample won't match SOURCE_EXT in the working-tree probe, but
    // the git history probe DOES see any file in a diff — we still
    // want to skip clearly-example tokens.
    expect(res.gitHistorySecretHits ?? []).toEqual([])
    rmSync(root, { recursive: true, force: true })
  })

  it('records diagnostic when the repo has no commits', () => {
    const root = mkRepo()
    const res = probeGitHistory(root, [])
    // No commits → `git log` returns an empty string; outcome is still
    // "probed" but commitsScanned is 0.
    expect(res.gitHistoryProbe?.outcome).toBe('probed')
    expect(res.gitHistoryProbe?.commitsScanned ?? 0).toBe(0)
    expect(res.gitHistorySecretHits).toBeUndefined()
    rmSync(root, { recursive: true, force: true })
  })

  it('caps hit count via maxHits', () => {
    const root = mkRepo()
    // Create a single commit with many distinct AKIA-shaped tokens so the
    // scan can hit the cap deterministically. 10 lines × 1 pattern.
    const lines: string[] = []
    for (let i = 0; i < 10; i++) {
      const token = 'AKIA' + String(i).padStart(2, '0') + 'ABCDEFGHIJKLMN'
      lines.push(`export const KEY_${i} = "${token}"`)
    }
    writeFileSync(join(root, 'keys.ts'), lines.join('\n') + '\n')
    commit(root, 'leak a lot')
    const res = probeGitHistory(root, [], { maxHits: 3 })
    expect(res.gitHistorySecretHits?.length).toBe(3)
    expect(res.gitHistoryProbe?.outcome).toBe('truncated')
    rmSync(root, { recursive: true, force: true })
  })
})
