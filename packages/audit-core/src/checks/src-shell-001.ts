import type { Check, CheckOutput } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SRC-SHELL-001',
  category: 'Code',
  primarySource: 'OWASP ASVS V5 Validation, OWASP Top 10 LLM07 System Prompt Leakage + general command-injection posture',
  confidence: 'HIGH',
  published: true,
} as const

/**
 * SRC-SHELL-001: MCP tool handler builds a shell command from an
 * argument-derived identifier.
 *
 * Only fires on `kind: 'directory'` targets — the hosted repo-scan.
 * Reads probe.directory.shellExecCallSites, which the probe populates
 * from a small set of conservative regex detectors (see
 * packages/audit-core/src/probe/directory.ts): the probe only captures
 * sites where the shell string is either a template literal / f-string
 * with an interpolation or a string concatenation. A fully static
 * command string is never captured, so does not fire.
 *
 * Severity: critical by default. Downgraded to medium if `taintSource`
 * looks like a module-level constant (ALL_CAPS or ending in `_PATH` /
 * `_BIN` / `_CMD`), which are typically bootstrap paths resolved at
 * import time rather than request arguments.
 */
export const srcShell001: Check = {
  id: 'SRC-SHELL-001',
  severity: 'critical',
  title: 'MCP tool handler builds a shell command from user-controlled input',
  run: (snapshot): CheckOutput[] => {
    if (snapshot.kind !== 'directory') return []
    const sites = snapshot.directory?.shellExecCallSites ?? []
    if (sites.length === 0) return []

    return sites.map((site) => {
      const downgrade = site.taintSource ? isLikelyConstant(site.taintSource) : false
      const severity: CheckOutput['severity'] = downgrade ? 'medium' : 'critical'
      const taintLabel = site.taintSource ? `\`${site.taintSource}\`` : 'a dynamic identifier'
      return {
        id: 'SRC-SHELL-001',
        severity,
        confidence: 'high' as const,
        title: `${kindLabel(site.kind)} at ${site.path}:${site.line}`,
        evidence: `The call-site builds its shell string from ${taintLabel}. If ${taintLabel} is reachable from an MCP tool argument (tools/call params), an attacker who can invoke the tool runs arbitrary commands with the server's privileges. Snippet: ${site.snippet}`,
        fix: toolFix(site.kind),
        docsUrl: 'https://patchbay-mcp.dev/docs/src-shell-001',
      }
    })
  },
}

function isLikelyConstant(id: string): boolean {
  if (/^[A-Z][A-Z0-9_]+$/.test(id)) return true
  return /(_PATH|_BIN|_CMD|_EXECUTABLE)$/.test(id)
}

function kindLabel(kind: NonNullable<ReturnType<typeof detectKind>>): string {
  switch (kind) {
    case 'js-exec': return 'child_process.exec with interpolated argument'
    case 'js-spawn-shell': return 'spawn with shell:true and interpolated argument'
    case 'py-subprocess': return 'subprocess.run with shell=True and interpolated argument'
    case 'py-os-system': return 'os.system with interpolated argument'
  }
}

type SiteKind = 'js-exec' | 'js-spawn-shell' | 'py-subprocess' | 'py-os-system'
function detectKind(k: string): SiteKind {
  return k as SiteKind
}

function toolFix(kind: SiteKind): string {
  if (kind === 'js-exec' || kind === 'js-spawn-shell') {
    return 'Use `execFile` with the binary name as the first argument and the untrusted values as discrete array elements. Never pass tool arguments through the shell. If a shell is unavoidable (pipes, redirects), escape every interpolated value with `shell-quote` or an equivalent, and validate against a strict allow-list first.'
  }
  return 'Pass the command as a list and leave `shell=False` (the default). Example: `subprocess.run(["git", "checkout", branch], check=True)`. If a shell is unavoidable, use `shlex.quote` on every interpolated value and validate against a strict allow-list first.'
}
