import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync } from 'node:fs'
import { join } from 'node:path'
import type { GitHistorySecretHit, GitHistoryScanInfo } from '../types'
import { isExample, redact, SECRET_PATTERNS } from './secret-patterns'

/**
 * Paths whose historical content we deliberately skip. A secret-shaped
 * string in these locations is nearly always a fixture, a placeholder,
 * or an upstream scan response captured in our own bench output — not a
 * secret the repository leaks. Kept in sync with the directory probe's
 * isTestPath, plus `bench/` for our own scan artifacts.
 */
const GIT_HISTORY_SKIP_PATH = [
  /(^|\/)(__tests__|__fixtures__|__mocks__|tests?|fixtures?|cypress|playwright|e2e)(\/|$)/i,
  /(^|\/)(test_[^/]+\.py|[^/]+_test\.py|conftest\.py)$/i,
  /\.(test|spec|e2e-spec|test-d)\.[a-z]+$/i,
  /^(docs?|examples?|samples?|spec|testing|integration-tests?|bench)(\/)/i,
  /(^|\/)golden-corpus[^/]*$/i,
]
function isSkippedPath(path: string): boolean {
  return GIT_HISTORY_SKIP_PATH.some((re) => re.test(path))
}

export interface GitHistoryScanOptions {
  /** Max commits to walk, newest first. Default 2000. */
  maxCommits?: number
  /** Buffer cap for `git log -p` output in bytes. Default 50 MiB. */
  maxBufferBytes?: number
  /** Max findings to collect before stopping. Default 100. */
  maxFindings?: number
  /** Max wall time in ms for the whole scan. Default 15_000. */
  timeoutMs?: number
}

export interface GitHistoryScanResult {
  hits: GitHistorySecretHit[]
  info: GitHistoryScanInfo
}

/**
 * Null-result sentinel: `.git/` missing, or `git` binary unavailable.
 * SRC-GIT-SECRET-001 distinguishes "not scanned" from "scanned, no hits".
 */
export const SCAN_UNAVAILABLE = null

/**
 * Walk the git log of `rootAbs` and look for secrets in added lines.
 *
 * Returns null when there is no git repo at `rootAbs` or when the `git`
 * binary cannot run. Returns an empty hits array when the walk finished
 * with no matches. Each hit is deduplicated by (pattern, match) so one
 * key committed + reverted + re-committed is one finding.
 *
 * Caller contract: the probe spawns `git log -p -n <N>` with no
 * user-controlled strings as arguments. The `rootAbs` is passed as `cwd`,
 * never interpolated into a command string.
 */
export function scanGitHistory(
  rootAbs: string,
  opts: GitHistoryScanOptions = {},
): GitHistoryScanResult | typeof SCAN_UNAVAILABLE {
  const maxCommits = opts.maxCommits ?? 2000
  const maxBufferBytes = opts.maxBufferBytes ?? 50 * 1024 * 1024
  const maxFindings = opts.maxFindings ?? 100
  const timeoutMs = opts.timeoutMs ?? 15_000

  // 1) .git/ must exist and be a directory (or a file, for worktrees).
  const gitPath = join(rootAbs, '.git')
  if (!existsSync(gitPath)) return SCAN_UNAVAILABLE
  try {
    lstatSync(gitPath)
  } catch {
    return SCAN_UNAVAILABLE
  }

  // 2) `git log` with all args as separate argv elements so the user-
  //    controlled `rootAbs` only reaches git as the spawn `cwd`.
  const args = [
    'log',
    '--no-color',
    '--no-merges',
    '-p',
    '--unified=0',
    `-n`,
    String(maxCommits),
    '--format=format:%x01%H%x01%an%x01%aI%x01%s%x01',
    // Exclude obvious noise directories at any depth. These do not take
    // paths as inputs; `:(exclude)` is a pathspec magic word.
    '--',
    '.',
    ':(exclude)node_modules',
    ':(exclude)vendor',
    ':(exclude)dist',
    ':(exclude).next',
    ':(exclude)target',
    ':(exclude)build',
    ':(exclude)out',
    ':(exclude)coverage',
  ]
  const res = spawnSync('git', args, {
    cwd: rootAbs,
    encoding: 'utf8',
    maxBuffer: maxBufferBytes,
    timeout: timeoutMs,
    // Prevent any shell interpolation.
    shell: false,
    // Isolate from a user gitconfig running pager or filters.
    env: {
      ...process.env,
      GIT_PAGER: 'cat',
      PAGER: 'cat',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
    },
  })

  // ENOBUFS (res.error.code === 'ENOBUFS') is a real-world outcome on
  // any large monorepo at the default cap. Node sets res.error and
  // kills the child with SIGTERM, but the partial stdout it had
  // collected is still available — using it means we SCAN what we
  // have and tell the caller the walk was truncated, instead of
  // silently returning "scan did not run" and blinding the check.
  const err = res.error as (NodeJS.ErrnoException | undefined)
  const isBufferErr = err && (err.code === 'ENOBUFS' || res.signal === 'SIGTERM')
  const isSpawnFailure = err && !isBufferErr
  if (isSpawnFailure) {
    return SCAN_UNAVAILABLE
  }
  if (typeof res.stdout !== 'string') {
    return SCAN_UNAVAILABLE
  }

  const stdout = res.stdout
  const truncatedByBuffer = !!isBufferErr || stdout.length >= maxBufferBytes - 1024
  const hits = parseLogOutput(stdout, maxFindings)
  const truncatedByFindings = hits.truncated
  const commitsWalked = hits.commitsWalked

  return {
    hits: hits.list,
    info: {
      commitsWalked,
      bytesScanned: stdout.length,
      truncated: truncatedByBuffer || truncatedByFindings,
      note:
        truncatedByBuffer
          ? 'git log output exceeded buffer cap; older commits were not scanned'
          : truncatedByFindings
            ? `stopped at max findings (${maxFindings})`
            : undefined,
    },
  }
}

interface ParsedHit {
  list: GitHistorySecretHit[]
  commitsWalked: number
  truncated: boolean
}

/**
 * Parses the output of `git log -p --format=<delimited>` and collects
 * secret matches on added lines. The format delimiter is `\x01` on both
 * sides of each header field so a commit subject containing a format
 * literal cannot confuse the parser.
 */
export function parseLogOutput(stdout: string, maxFindings: number): ParsedHit {
  const byValue = new Map<string, GitHistorySecretHit>()
  let commitsWalked = 0
  let truncated = false

  // Walk line by line. Track:
  //  - current commit header fields
  //  - current `+++ b/<path>` target for added lines
  //  - whether we are inside a diff body (vs the header area)
  let curCommit = ''
  let curAuthor = ''
  let curDate = ''
  let curSubject = ''
  let curPath = ''

  const lines = stdout.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (byValue.size >= maxFindings) {
      truncated = true
      break
    }
    const line = lines[i]!
    if (line.length === 0) continue

    // Commit header: `\x01<sha>\x01<author>\x01<date>\x01<subject>\x01`.
    if (line.charCodeAt(0) === 0x01) {
      const parts = line.split('\x01')
      // parts[0] is '' (the leading delimiter). Expect 6 parts total.
      if (parts.length >= 5 && parts[1] && parts[1].length >= 7) {
        curCommit = parts[1]
        curAuthor = parts[2] ?? ''
        curDate = parts[3] ?? ''
        curSubject = parts[4] ?? ''
        curPath = ''
        commitsWalked++
      }
      continue
    }

    // Diff file marker. We only record the destination path.
    if (line.startsWith('+++ ')) {
      // `+++ b/<path>` or `+++ /dev/null` for deletes.
      const p = line.slice(4)
      curPath = p.startsWith('b/') ? p.slice(2) : p === '/dev/null' ? '' : p
      continue
    }

    // Only ADDED lines carry secrets being introduced in this commit.
    // Skip the `+++` header (already handled) and any binary / rename
    // notices that happen to start with '+'.
    if (line.charCodeAt(0) !== 0x2b /* '+' */) continue
    if (line.startsWith('+++')) continue
    if (!curCommit) continue
    // Suppress diff bodies in test/fixture/doc/bench paths; a secret-
    // shaped string there is a fixture or an upstream scan capture, not
    // a credential the repository leaks.
    if (curPath && isSkippedPath(curPath)) continue

    const added = line.slice(1)
    if (added.length === 0) continue

    for (const { name, re } of SECRET_PATTERNS) {
      // Reset lastIndex because we reuse global regexes across lines.
      re.lastIndex = 0
      let m: RegExpExecArray | null
      while ((m = re.exec(added)) !== null) {
        const value = m[0]
        if (isExample(value)) continue
        const key = `${name}::${value}`
        const existing = byValue.get(key)
        if (existing) {
          existing.commitCount++
          // git log is newest → oldest. The current commit is OLDER than
          // what we already stored, so update `first*` to this one.
          existing.firstCommit = curCommit
          existing.firstAuthor = curAuthor
          existing.firstDate = curDate
          existing.firstSubject = curSubject
          // Keep the earliest path we have — first one wins.
        } else {
          byValue.set(key, {
            pattern: name,
            sample: redact(value),
            firstCommit: curCommit,
            firstAuthor: curAuthor,
            firstDate: curDate,
            firstSubject: curSubject,
            lastCommit: curCommit,
            lastDate: curDate,
            path: curPath || '(unknown)',
            commitCount: 1,
            stillPresentInHead: false,
          })
          if (byValue.size >= maxFindings) {
            truncated = true
            break
          }
        }
      }
      if (truncated) break
    }
  }

  return { list: Array.from(byValue.values()), commitsWalked, truncated }
}
