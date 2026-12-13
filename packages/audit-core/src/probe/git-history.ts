import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import type { DirectoryProbe } from '../types'

/**
 * Secret detectors reused from the working-tree scan in probe/directory.ts.
 * Duplicated verbatim so a divergence here can't silently narrow the
 * history scan. If the directory probe adds a pattern, mirror it.
 *
 * Tighter than a general-purpose secret scanner on purpose — we care
 * about tokens that a real adversary can USE (OpenAI, AWS, GitHub,
 * Slack, generic 32-hex-char key/token/password assignments). Noise
 * from "aws_region=us-east-1" or "github_user=alice" is already out of
 * scope.
 */
const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9]{40,}\b/g },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'github-token', re: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { name: 'slack-bot-token', re: /\bxoxb-\d{10,}-\d{10,}-[A-Za-z0-9]{20,}\b/g },
  { name: 'generic-hex-secret', re: /(?:key|token|secret|password)\s*[:=]\s*['"][A-Fa-f0-9]{32,}['"]/g },
]

const EXAMPLE_PATTERNS = [
  /example/i, /sample/i, /dummy/i, /placeholder/i,
  /your[-_][a-z0-9_-]*(key|token|secret)/i,
  /xxxx|xxxxxx|aaaaaa|bbbbbb|000000/i, /test[-_]?(key|token)/i, /fake[-_]?/i,
  /fixture/i, /mock/i, /must[-_]?not[-_]?surface/i,
  /^sk-(xxx|example|test|dummy|aaaa)/i,
]

export interface GitHistoryProbeOptions {
  /** Maximum number of commits to walk. Defaults to 500. */
  maxCommits?: number
  /** Maximum diff size (bytes) per commit. Defaults to 512 KiB. */
  maxBytesPerDiff?: number
  /** Maximum number of hits to collect. Defaults to 50. */
  maxHits?: number
  /** Timeout for each git invocation, in ms. Defaults to 15 seconds. */
  gitTimeoutMs?: number
}

export type GitHistoryProbeResult = Pick<DirectoryProbe, 'gitHistorySecretHits' | 'gitHistoryProbe'>

/**
 * Scan a repository's git history for secrets that were introduced in
 * some commit but no longer appear in the working tree. Current-tree
 * hits (already in `currentHits`) are skipped — SECRET-001 covers them,
 * and a secret that is still in HEAD is not a "forgot to rewrite
 * history" problem, it's a live leak.
 *
 * We intentionally keep this probe self-contained:
 *   - calls `git` with execFileSync and `-C <root>` (no shell).
 *   - caps total commits, diff bytes per commit and total hits.
 *   - never follows submodules (`git log --no-walk-submodules` is implicit).
 *   - runs only when the root contains a real `.git` directory.
 *
 * The check wrapping this (SRC-GIT-SECRET-001) treats every returned
 * hit as critical because a secret that has entered history is public
 * for anyone with repo access, including every past contributor, and
 * rotation is the only remedy.
 */
export function probeGitHistory(
  root: string,
  currentHits: Array<{ path: string; line: number; pattern: string; match: string }>,
  opts: GitHistoryProbeOptions = {},
): GitHistoryProbeResult {
  const maxCommits = opts.maxCommits ?? 500
  const maxBytesPerDiff = opts.maxBytesPerDiff ?? 512 * 1024
  const maxHits = opts.maxHits ?? 50
  const timeout = opts.gitTimeoutMs ?? 15000

  const gitDir = join(root, '.git')
  if (!existsSync(gitDir)) {
    return { gitHistoryProbe: { outcome: 'no-git-dir' } }
  }
  try {
    // A submodule stores `.git` as a FILE pointing to the superproject's
    // modules dir; we only probe a real repo directory.
    if (!lstatSync(gitDir).isDirectory()) {
      return { gitHistoryProbe: { outcome: 'no-git-dir', reason: 'not a directory (likely a submodule)' } }
    }
  } catch {
    return { gitHistoryProbe: { outcome: 'no-git-dir', reason: 'stat failed' } }
  }

  let shas: string[]
  try {
    const out = execFileSync(
      'git',
      ['-C', root, 'log', '--all', '--no-merges', `-n${maxCommits}`, '--pretty=format:%H'],
      { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 4 * 1024 * 1024 },
    )
    shas = out.split('\n').map((s) => s.trim()).filter((s) => /^[0-9a-f]{40}$/i.test(s))
  } catch (e) {
    const msg = (e as NodeJS.ErrnoException)?.code
    if (msg === 'ENOENT') return { gitHistoryProbe: { outcome: 'no-git-binary' } }
    return { gitHistoryProbe: { outcome: 'error', reason: (e as Error).message.slice(0, 200) } }
  }

  // Build the dedupe key from HEAD hits so we only report secrets that
  // existed in some past commit but are no longer in the working tree.
  // Key is pattern + match so `sk-*` tokens rotated into different files
  // over time still de-dupe to the same current leak.
  const currentKeys = new Set<string>()
  for (const h of currentHits) currentKeys.add(`${h.pattern}:${h.match}`)

  const hits: NonNullable<DirectoryProbe['gitHistorySecretHits']> = []
  let commitsScanned = 0
  let commitsSkipped = 0
  let truncated = false

  outer: for (const sha of shas) {
    if (hits.length >= maxHits) { truncated = true; break }
    let patch: string
    try {
      // --unified=0 keeps only the changed lines, reducing diff size.
      // --no-color so ANSI never hits the regex path. -z not used — we
      // want line-based scanning, not NUL-separated paths.
      const raw = execFileSync(
        'git',
        [
          '-C', root, 'show', sha,
          '--format=%H%n%cI%n%ae', // header: sha, ISO 8601 commit date, author email
          '--no-color',
          '--no-notes',
          '--unified=0',
          '--',
        ],
        { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: maxBytesPerDiff + 4 * 1024 },
      )
      if (Buffer.byteLength(raw, 'utf8') > maxBytesPerDiff) {
        commitsSkipped++
        continue
      }
      patch = raw
    } catch {
      commitsSkipped++
      continue
    }

    commitsScanned++
    const [headerSha, headerDate, headerEmail, ...bodyLines] = patch.split('\n')
    if (!headerSha || !headerDate) { commitsSkipped++; continue }
    const body = bodyLines.join('\n')
    const authorEmail = headerEmail || undefined
    const committedAt = headerDate

    // Walk the diff body line by line. `+++ b/<path>` tags the file we
    // are currently inside; `+<line>` is an added line (we only look at
    // additions, so a secret that was deleted later is still caught in
    // the commit that introduced it). `@@ -a,b +c,d @@` resets the
    // destination line counter to `c`.
    let currentPath: string | undefined
    let destLine = 0
    const lines = body.split('\n')
    for (const raw of lines) {
      if (raw.startsWith('+++ ')) {
        const p = raw.slice(4)
        currentPath = p.startsWith('b/') ? p.slice(2) : (p === '/dev/null' ? undefined : p)
        continue
      }
      if (raw.startsWith('--- ')) continue
      if (raw.startsWith('diff --git ')) { currentPath = undefined; destLine = 0; continue }
      // Hunk header: @@ -a[,b] +c[,d] @@
      const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
      if (hunk) {
        destLine = Number(hunk[1])
        continue
      }
      if (!currentPath) continue
      if (!raw.startsWith('+')) continue
      // `+++` was handled above; only true additions reach here.
      const added = raw.slice(1)
      for (const { name: pname, re } of SECRET_PATTERNS) {
        re.lastIndex = 0
        let m: RegExpExecArray | null
        while ((m = re.exec(added)) !== null) {
          if (EXAMPLE_PATTERNS.some((p) => p.test(m![0]))) continue
          if (EXAMPLE_PATTERNS.some((p) => p.test(added))) continue
          const key = `${pname}:${m[0]}`
          if (currentKeys.has(key)) continue
          // Also dedupe against earlier history hits — we only want
          // one entry per (secret, commit, path).
          if (hits.some((h) => h.commit === headerSha && h.pattern === pname && h.match === m![0] && h.path === currentPath)) {
            continue
          }
          hits.push({
            commit: headerSha,
            committedAt,
            authorEmail,
            path: currentPath,
            line: destLine,
            pattern: pname,
            match: m[0],
          })
          if (hits.length >= maxHits) { truncated = true; break outer }
        }
      }
      destLine++
    }
  }

  const result: GitHistoryProbeResult = {
    gitHistoryProbe: {
      outcome: truncated ? 'truncated' : 'probed',
      commitsScanned,
      commitsSkipped,
    },
  }
  if (hits.length > 0) result.gitHistorySecretHits = hits
  return result
}
