import type { Check, CheckOutput, GitHistorySecretHit } from '../types'

/**
 * Methodology metadata.
 */
export const METADATA = {
  id: 'SRC-GIT-SECRET-001',
  category: 'Secrets',
  primarySource: 'CWE-540 Inclusion of Sensitive Information in Source Code + OWASP ASVS V7.1.1',
  confidence: 'HIGH',
  published: true,
} as const

/**
 * SRC-GIT-SECRET-001: a scanned repository has committed a credential at
 * some point in its git history. The current file tree may be clean —
 * SECRET-001 only sees the working copy — but the value remains
 * reachable to anyone who can clone the repository.
 *
 * Only fires on `kind: 'directory'` targets AND only when the probe had
 * a `.git/` directory to walk. A tarball-based scan (hosted repo-scan)
 * never has git history and the check is silent there.
 *
 * Severity:
 *   critical  pattern match is still in HEAD too (operator thinks the
 *             key is in a file; forgetting history keeps it exposed)
 *   high      pattern match is only in history (deleted / rotated in a
 *             later commit but still fetchable)
 *   info      scan truncated at the budget cap — a note that older
 *             commits were not examined, no secret details
 *
 * One finding per unique (pattern, redacted-sample) pair. The redacted
 * sample is the first 8 characters of the match plus the full length, so
 * the operator can locate the exposed value in their history without
 * the report itself carrying the full secret.
 */
export const srcGitSecret001: Check = {
  id: 'SRC-GIT-SECRET-001',
  severity: 'critical',
  title: 'Credential committed to git history and still reachable from clone',
  run: (snapshot): CheckOutput[] => {
    if (snapshot.kind !== 'directory') return []
    const hits = snapshot.directory?.gitHistorySecretHits
    const info = snapshot.directory?.gitHistoryScan
    // Both-undefined means the scan didn't run — no .git/ or no git
    // binary. Silent. Only emit once hits were actually attempted.
    if (!hits || !info) return []

    const out: CheckOutput[] = []
    const sorted = [...hits].sort((a, b) => Number(b.stillPresentInHead) - Number(a.stillPresentInHead))

    for (const hit of sorted) {
      out.push(renderHit(hit))
    }

    // Surface a truncation note once at info so a clean report on a
    // very large repo isn't read as "all history was examined and
    // nothing was found".
    if (info.truncated && out.length < 100) {
      out.push({
        id: 'SRC-GIT-SECRET-001',
        severity: 'info',
        title: 'Git-history secret scan was truncated',
        evidence: info.note
          ? `Only ${info.commitsWalked} commits scanned; ${info.note}.`
          : `Only ${info.commitsWalked} commits scanned; older history was not examined.`,
        confidence: 'low',
        fix: 'Re-run with --git-max-commits <N> raised, or audit older history out-of-band.',
        docsUrl: 'https://patchbay-mcp.dev/docs/src-git-secret-001',
      })
    }

    return out
  },
}

function renderHit(hit: GitHistorySecretHit): CheckOutput {
  const windowDays = commitWindowDays(hit.firstDate, hit.lastDate)
  const whenLine = windowDays > 0
    ? `${hit.firstDate.slice(0, 10)} → ${hit.lastDate.slice(0, 10)} (${windowDays}d)`
    : hit.firstDate.slice(0, 10)
  const evidence =
    `Pattern: ${hit.pattern}\n` +
    `Sample:  ${hit.sample}\n` +
    `Commits: ${hit.commitCount}  ${whenLine}\n` +
    `First:   ${shortSha(hit.firstCommit)} by ${hit.firstAuthor}\n` +
    `Path:    ${hit.path}\n` +
    (hit.stillPresentInHead
      ? 'Status:  still present in the current working tree (HEAD).'
      : 'Status:  removed from HEAD but reachable via git log / fetch.')

  return {
    id: 'SRC-GIT-SECRET-001',
    severity: hit.stillPresentInHead ? 'critical' : 'high',
    confidence: 'high',
    title: hit.stillPresentInHead
      ? `Credential committed to git history and still in HEAD (${hit.pattern})`
      : `Credential committed to git history (${hit.pattern})`,
    evidence,
    fix: hit.stillPresentInHead
      ? 'Rotate the key at the provider, remove it from the working tree AND rewrite history with `git filter-repo --invert-paths --path <file>` (or BFG), then force-push. Rotating alone leaves the old key reachable to anyone who already cloned.'
      : 'Treat the key as compromised and rotate it at the provider. Deletion from a later commit does NOT remove it from a clone; every past collaborator still has it.',
    docsUrl: 'https://patchbay-mcp.dev/docs/src-git-secret-001',
  }
}

function shortSha(sha: string): string {
  return sha.slice(0, 7)
}

function commitWindowDays(first: string, last: string): number {
  const f = Date.parse(first)
  const l = Date.parse(last)
  if (!Number.isFinite(f) || !Number.isFinite(l)) return 0
  const ms = Math.abs(l - f)
  return Math.round(ms / (24 * 60 * 60 * 1000))
}
