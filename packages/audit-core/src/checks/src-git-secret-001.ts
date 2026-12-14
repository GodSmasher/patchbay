import type { Check, CheckOutput } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SRC-GIT-SECRET-001',
  category: 'Supply chain',
  primarySource: 'Common credential-pattern regex library + GitHub "rotate or rewrite" guidance for leaked secrets',
  confidence: 'HIGH',
  published: true,
} as const

/**
 * Secrets found in the repository's git history but no longer in the
 * working tree. Current-tree hits are SECRET-001's job; this check
 * exclusively reports commits that introduced a secret that has since
 * been removed — a state operators commonly mistake for "fixed".
 *
 * The github docs are unambiguous: a secret added to git history is
 * considered compromised the moment it is pushed, even after a
 * follow-up commit deletes it, because anyone with repo access (or any
 * past CI run) can reconstruct the value with `git log -p`. The only
 * remedies are to rotate the credential and to rewrite history
 * (`git filter-repo`), in that order.
 *
 * Severity is critical. Confidence is high — the match comes from a
 * tight regex against the diff of a specific commit, so the finding
 * can be reproduced by anyone with `git show <sha>`. The commit SHA,
 * date and author email are in the evidence so operators can jump to
 * the exact commit; the raw token is redacted.
 */
export const srcGitSecret001: Check = {
  id: 'SRC-GIT-SECRET-001',
  severity: 'critical',
  title: 'Secret in git history (removed from HEAD but still recoverable)',
  run: (snapshot): CheckOutput[] => {
    const d = snapshot.directory
    if (!d || !d.gitHistorySecretHits || d.gitHistorySecretHits.length === 0) return []
    return d.gitHistorySecretHits.map((hit) => {
      const shortSha = hit.commit.slice(0, 7)
      const byLine = hit.authorEmail ? ` by ${redactEmail(hit.authorEmail)}` : ''
      return {
        id: 'SRC-GIT-SECRET-001',
        severity: 'critical' as const,
        confidence: 'high' as const,
        title: `Secret in git history: ${hit.path}@${shortSha}`,
        evidence:
          `Commit ${shortSha} (${hit.committedAt}${byLine}) added a "${hit.pattern}" token to ${hit.path} ` +
          `at line ${hit.line}: ${redact(hit.match)}. The token is no longer in HEAD but anyone with ` +
          `repository access can recover it with \`git show ${hit.commit}\`.`,
        fix:
          `Rotate the leaked credential immediately — assume it is public. Then rewrite history to drop ` +
          `the secret value from every reachable commit (e.g. \`git filter-repo --invert-paths ` +
          `--path ${hit.path}\` or a BFG run), force-push, and tell collaborators to re-clone. Deletion ` +
          `in a follow-up commit is NOT sufficient.`,
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-git-secret-001',
      }
    })
  },
}

function redact(s: string): string {
  if (s.length <= 8) return '***'
  return `${s.slice(0, 4)}…${s.slice(-2)}`
}

function redactEmail(e: string): string {
  const at = e.indexOf('@')
  if (at <= 0) return '***'
  const local = e.slice(0, at)
  const domain = e.slice(at + 1)
  const shortLocal = local.length <= 2 ? '*'.repeat(local.length) : `${local[0]}***${local[local.length - 1]}`
  return `${shortLocal}@${domain}`
}
