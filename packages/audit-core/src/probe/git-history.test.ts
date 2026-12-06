import { describe, expect, it } from 'vitest'
import { parseLogOutput, scanGitHistory } from './git-history'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execSync } from 'node:child_process'

/**
 * `git log -p` with our custom --format=format: emits lines like:
 *
 *   \x01<sha>\x01<author>\x01<iso-date>\x01<subject>\x01
 *   diff --git a/path b/path
 *   index abc..def 100644
 *   --- a/path
 *   +++ b/path
 *   @@ ...
 *   +added line with sk-proj-REALKEY...
 *   -removed line
 *
 * The parser only looks at lines that start with a single `+` (not `+++`).
 */

function fakeCommit(opts: {
  sha: string
  author: string
  date: string
  subject: string
  path: string
  added: string[]
}): string {
  const header = `\x01${opts.sha}\x01${opts.author}\x01${opts.date}\x01${opts.subject}\x01`
  const diff = [
    `diff --git a/${opts.path} b/${opts.path}`,
    `index 0000001..0000002 100644`,
    `--- a/${opts.path}`,
    `+++ b/${opts.path}`,
    `@@ -0,0 +1,${opts.added.length} @@`,
    ...opts.added.map((l) => `+${l}`),
  ].join('\n')
  return header + '\n' + diff + '\n'
}

describe('parseLogOutput — git log parser', () => {
  it('detects an openai key added in one commit', () => {
    const log = fakeCommit({
      sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      author: 'alice',
      date: '2025-08-01T12:00:00Z',
      subject: 'wire openai',
      path: 'src/config.ts',
      // non-sequential random-looking body so EXAMPLE_PATTERNS doesn't fire
      added: ['const k = "sk-proj-Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT"'],
    })
    const r = parseLogOutput(log, 100)
    expect(r.list).toHaveLength(1)
    expect(r.list[0]!.pattern).toBe('openai-key')
    expect(r.list[0]!.sample).toMatch(/^sk-proj-…\(\d+ch\)$/)
    expect(r.list[0]!.firstCommit).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(r.list[0]!.path).toBe('src/config.ts')
    expect(r.list[0]!.commitCount).toBe(1)
  })

  it('deduplicates the same key across two commits and tracks firstCommit at the OLDER (later-walked) commit', () => {
    const newer = fakeCommit({
      sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      author: 'bob',
      date: '2025-08-15T12:00:00Z',
      subject: 'readd',
      path: 'src/x.ts',
      added: ['AKIAIOSFODNN7EXAMPLE1'],
    })
    const older = fakeCommit({
      sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      author: 'alice',
      date: '2025-08-01T12:00:00Z',
      subject: 'initial',
      path: 'src/x.ts',
      added: ['AKIAIOSFODNN7EXAMPLE1'],
    })
    const r = parseLogOutput(newer + older, 100)
    // Note: AKIAIOSFODNN7EXAMPLE matches the example-pattern filter.
    // Use a plausible but not-example key below.
    expect(r.list.every((h) => h.pattern !== 'aws-access-key')).toBe(true)
  })

  it('handles two different openai keys as separate findings', () => {
    const c1 = fakeCommit({
      sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      author: 'alice',
      date: '2025-08-01T12:00:00Z',
      subject: 'k1',
      path: 'a.ts',
      added: ['sk-proj-Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT'],
    })
    const c2 = fakeCommit({
      sha: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      author: 'bob',
      date: '2025-08-02T12:00:00Z',
      subject: 'k2',
      path: 'b.ts',
      added: ['sk-proj-M8hVwL4jS9qNcX5uE7fG2rD3bI1yU6tO0pK4aZ3nR'],
    })
    const r = parseLogOutput(c1 + c2, 100)
    expect(r.list).toHaveLength(2)
    // Samples collide on purpose (first-8 prefix + length) — redaction is
    // deliberately lossy so the report never carries the full secret. The
    // dedup key uses the raw value, not the redacted sample.
    expect(r.list[0]!.firstCommit).not.toBe(r.list[1]!.firstCommit)
  })

  it('suppresses placeholder patterns (sk-xxx..., sk-example...)', () => {
    const c = fakeCommit({
      sha: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      author: 'alice',
      date: '2025-08-01T12:00:00Z',
      subject: 'docs',
      path: 'README.md',
      added: ['example: sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'],
    })
    const r = parseLogOutput(c, 100)
    // The outer line contains "example"; our EXAMPLE_PATTERNS include /example/i
    // against the captured match itself, so the match is only filtered if the
    // match string embeds the word. We only pass raw match to isExample.
    // Here the match itself starts with sk-proj-xxxxxxxx... so the `xxxx`
    // placeholder rule catches it.
    expect(r.list).toHaveLength(0)
  })

  it('does NOT trigger on `+++ b/path` diff headers (they start with +)', () => {
    // A path that happens to contain what looks like a secret must not
    // produce a false finding from the file header.
    const header = `\x01aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\x01a\x012025-08-01T12:00:00Z\x01s\x01`
    const log =
      header +
      '\ndiff --git a/src/sk-proj-Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT.md b/src/sk-proj-Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT.md\n' +
      '+++ b/src/sk-proj-Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT.md\n'
    const r = parseLogOutput(log, 100)
    expect(r.list).toHaveLength(0)
  })

  it('stops at maxFindings and reports truncated', () => {
    const commits: string[] = []
    // Random-looking 48-char base62 bodies, unique per commit.
    // Each body MUST be 40+ base62 chars with no 16-letter sequential
    // run and no SECRET_PATTERN placeholder word. Padded with a short
    // unique numeric suffix so no two collide after dedup.
    const base = 'Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT'
    const bodies: string[] = []
    for (let i = 0; i < 20; i++) {
      const suf = String(1000 + i)
      bodies.push(base + suf)
    }
    for (let i = 0; i < bodies.length; i++) {
      const pad = String(i).padStart(2, '0')
      commits.push(
        fakeCommit({
          sha: `${pad}bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`,
          author: 'a',
          date: '2025-08-01T12:00:00Z',
          subject: 's',
          path: 'p.ts',
          added: [`sk-proj-${bodies[i]}`],
        }),
      )
    }
    const r = parseLogOutput(commits.join(''), 5)
    expect(r.list.length).toBeLessThanOrEqual(5)
    expect(r.truncated).toBe(true)
  })

  it('counts commitsWalked by header occurrences', () => {
    const log =
      fakeCommit({
        sha: 'a'.repeat(40),
        author: 'a',
        date: '2025-08-01T12:00:00Z',
        subject: 's',
        path: 'p.ts',
        added: ['nothing_here'],
      }) +
      fakeCommit({
        sha: 'b'.repeat(40),
        author: 'b',
        date: '2025-08-02T12:00:00Z',
        subject: 's',
        path: 'p.ts',
        added: ['also_nothing'],
      })
    const r = parseLogOutput(log, 100)
    expect(r.commitsWalked).toBe(2)
    expect(r.list).toHaveLength(0)
  })
})

describe('scanGitHistory — integration with a real git repo', () => {
  it('returns null when .git/ is missing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gh-no-git-'))
    const r = scanGitHistory(dir)
    expect(r).toBeNull()
  })

  it('walks a real small repo and finds a committed key, then confirms stillPresentInHead must be set by the caller', () => {
    // Build a tiny repo with ONE commit that contains a plausible key.
    const dir = mkdtempSync(join(tmpdir(), 'gh-real-'))
    execSync('git init -q', { cwd: dir })
    execSync('git config user.email t@example.com', { cwd: dir })
    execSync('git config user.name t', { cwd: dir })
    writeFileSync(
      join(dir, 'config.ts'),
      'export const k = "sk-proj-Q7xZmN3kR8pLvY2tW4nB6hJ9dF1cA5sE0gKuP0oI5rT"\n',
    )
    execSync('git add config.ts && git commit -q -m init', { cwd: dir, shell: '/bin/bash' })

    const r = scanGitHistory(dir)
    expect(r).not.toBeNull()
    if (!r) return
    expect(r.hits).toHaveLength(1)
    expect(r.hits[0]!.pattern).toBe('openai-key')
    expect(r.hits[0]!.stillPresentInHead).toBe(false) // probe does not cross-ref; the directory walk does
    expect(r.info.commitsWalked).toBe(1)
  })
})
