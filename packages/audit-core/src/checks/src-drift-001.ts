import type { Check, CheckOutput } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SRC-DRIFT-001',
  category: 'Supply chain',
  primarySource: 'npm "Avoid unlocked dependency drift" guidance + pnpm/Poetry/uv lockfile docs',
  confidence: 'HIGH',
  published: true,
} as const

/**
 * Supply-chain hygiene: a commit edited a dependency manifest but did
 * not touch the matching lockfile in the same commit, or the repo ships
 * a manifest with no lockfile at all.
 *
 * Why it matters: without a lockfile diff in the same commit, the
 * resolved transitive-dependency version can diverge between the
 * developer's machine, every CI runner and production. A caret range
 * like "^1.4.0" that was pinned to 1.4.7 at dev time can resolve to
 * 1.5.3 on next install, and a malicious 1.5.3 published after the
 * manifest change reaches prod with no review trail. The "Avoid
 * unlocked dependency drift" pattern is long-standing advice from the
 * npm, pnpm, Poetry and uv teams; patchbay surfaces it at a visible
 * severity so it shows up in a hosted repo scan.
 *
 * Severity:
 *   medium   per-commit drift (manifest edited, lockfile not updated in the same commit).
 *   low      ecosystem has a manifest at HEAD but no lockfile at all — the repo chose not to track resolved versions.
 *
 * Confidence is HIGH for both — the reproduction is deterministic
 * (`git show <sha> --name-status` or `git ls-tree -r HEAD`).
 */
export const srcDrift001: Check = {
  id: 'SRC-DRIFT-001',
  severity: 'medium',
  title: 'Dependency manifest drifted from lockfile',
  run: (snapshot): CheckOutput[] => {
    const d = snapshot.directory
    if (!d) return []
    const out: CheckOutput[] = []

    for (const hit of d.manifestDriftHits ?? []) {
      const shortSha = hit.commit.slice(0, 7)
      const by = hit.authorEmail ? ` by ${redactEmail(hit.authorEmail)}` : ''
      out.push({
        id: 'SRC-DRIFT-001',
        severity: 'medium' as const,
        confidence: 'high' as const,
        title: `Lockfile not updated with ${hit.manifestPath} @${shortSha}`,
        evidence:
          `Commit ${shortSha} (${hit.committedAt}${by}) edited ${hit.manifestPath} but did not ` +
          `touch ${hit.expectedLockfile} in the same commit. The resolved transitive-dependency ` +
          `set can diverge between developer machines, CI and production.`,
        fix:
          `Re-run the ecosystem's install in the repo root (npm install / pnpm install / ` +
          `uv sync / poetry lock --no-update / pip-compile / cargo generate-lockfile), stage the updated lockfile and ` +
          `amend commit ${shortSha} (or add a follow-up commit) so manifest and lockfile ` +
          `change together. For CI, add a check that fails when a manifest edit is pushed ` +
          `without the paired lockfile update.`,
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-drift-001',
      })
    }

    for (const miss of d.manifestLockfileMissing ?? []) {
      // Example, sample, template and CI folders are not what gets deployed;
      // nobody expects a lockfile there (3 of 3 hits in the 17-repo run).
      if (NOT_SHIPPED_RE.test(miss.manifestPath)) continue
      out.push({
        id: 'SRC-DRIFT-001',
        severity: 'low' as const,
        confidence: 'high' as const,
        title: `No lockfile for ${miss.ecosystem} (${miss.manifestPath})`,
        evidence:
          `Repository has a ${miss.ecosystem === 'npm' ? 'package.json' : miss.ecosystem === 'cargo' ? 'Cargo.toml for a binary crate' : 'Python dependency manifest'} ` +
          `at ${miss.manifestPath} but no lockfile at HEAD, so resolved versions are not pinned. ` +
          `Every install can bring in a different transitive-dependency version.`,
        fix:
          miss.ecosystem === 'npm'
            ? 'Run `npm install` / `pnpm install` / `yarn install` once to generate a lockfile, commit it, and remove any `.gitignore` rule that suppressed it.'
            : miss.ecosystem === 'cargo'
              ? 'Run `cargo generate-lockfile` once to generate Cargo.lock, commit it, and remove any `.gitignore` rule that suppressed it. Binary crates should commit the lockfile so the shipped dependency set is the reviewed one.'
              : 'Switch to a lockfile-tracked workflow: `uv lock`, `poetry lock`, `pdm lock`, or `pip-compile` with a committed constraints.txt, and commit the generated file.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-drift-001',
      })
    }

    return out
  },
}

/** A manifest in one of these folders, at any depth, is illustration or tooling, not the server. */
export const NOT_SHIPPED_RE =
  /(?:^|[\\/])(?:examples?|samples?|demos?|templates?|fixtures?|docs?|tests?|__tests__|e2e|benchmarks?|\.github|\.devcontainer)[\\/]/i

function redactEmail(e: string): string {
  const at = e.indexOf('@')
  if (at <= 0) return '***'
  const local = e.slice(0, at)
  const domain = e.slice(at + 1)
  const shortLocal = local.length <= 2 ? '*'.repeat(local.length) : `${local[0]}***${local[local.length - 1]}`
  return `${shortLocal}@${domain}`
}
