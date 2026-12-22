import type { Check, CheckOutput, Confidence, Severity, ShellExecCallSite } from '../types'

/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'SRC-SHELL-001',
  category: 'Code',
  // CWE-78 is the right pin (OS command injection). The earlier "OWASP
  // LLM07 System Prompt Leakage" cite from v0.14 was wrong (that item
  // covers prompt leakage, not command injection). ASVS V5.3.4 is the
  // shell-metacharacter validation requirement.
  primarySource: 'CWE-78 Improper Neutralization of Special Elements used in an OS Command + OWASP ASVS V5.3.4',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

/**
 * SRC-SHELL-001: source code passes argument-derived data into a shell
 * sink (exec / spawn with shell / subprocess.run with shell=True /
 * os.system / asyncio.create_subprocess_shell / eval / new Function).
 *
 * Only fires on `kind: 'directory'` targets — the hosted repo-scan.
 * Reads probe.directory.shellExecCallSites. Each site carries:
 *   - area: 'handler' | 'build' | 'test' | 'other'
 *   - hasHandlerContextInFile: boolean (file registers an MCP tool)
 *   - firstArgKind: 'literal' | 'dynamic'
 *   - hasSanitizer: shlex.quote / shell-quote / Number() etc. wraps it
 *   - allTaintSources: every interpolated identifier
 *
 * Severity decision:
 *   critical  handler context + dynamic + no sanitizer + any taint source
 *             is non-constant
 *   high      area 'other' with handler context in the file but site is
 *             outside the handler's file, OR sanitizer present (sanitiser
 *             bypasses are a real class, keep it loud)
 *   medium    area 'other' with no handler context, dynamic, no sanitizer
 *   low       area 'build' or site is downgraded (every taint source is a
 *             module-level constant, or hasSanitizer)
 *   info      area 'test' (slipped through the walker's exclusion)
 *
 * One aggregated finding per file. Snippets of the first 3 sites are
 * included in the evidence, remaining sites listed as "+ N more" so we
 * don't flood a mono-repo with dozens of findings on one file.
 */
export const srcShell001: Check = {
  id: 'SRC-SHELL-001',
  severity: 'critical',
  title: 'MCP tool handler builds a shell command from user-controlled input',
  run: (snapshot): CheckOutput[] => {
    if (snapshot.kind !== 'directory') return []
    const sites = snapshot.directory?.shellExecCallSites ?? []
    if (sites.length === 0) return []

    const byFile = new Map<string, ShellExecCallSite[]>()
    for (const s of sites) {
      const arr = byFile.get(s.path) ?? []
      arr.push(s)
      byFile.set(s.path, arr)
    }

    const out: CheckOutput[] = []
    for (const [path, group] of byFile) {
      const top = classify(group)
      if (!top) continue
      const anchor = group[0]!
      const snippetList = group
        .slice(0, 3)
        .map((s) => `line ${s.line}: ${s.snippet}`)
        .join('\n')
      const moreNote = group.length > 3 ? `\n(+ ${group.length - 3} more sites in this file)` : ''
      const taintNames = Array.from(
        new Set(group.flatMap((s) => s.allTaintSources ?? (s.taintSource ? [s.taintSource] : []))),
      )
      const taintLabel = taintNames.length > 0 ? taintNames.map((n) => `\`${n}\``).join(', ') : 'a dynamic value'
      const context =
        anchor.area === 'handler'
          ? 'Inside an MCP tool / resource / prompt handler, the call-site'
          : anchor.hasHandlerContextInFile
            ? "In a file that registers MCP handlers, the call-site"
            : anchor.area === 'build'
              ? 'In build, setup or command-line code (not a tool handler), the call-site'
              : 'The call-site'
      const sanitizerNote = top.hasSanitizer
        ? ' A sanitiser (e.g. `shlex.quote` / `shell-quote`) was detected; sanitiser bypasses still exist, so the finding is retained at reduced severity.'
        : ''
      const kindNote = kindLabel(anchor.kind)
      out.push({
        id: 'SRC-SHELL-001',
        severity: top.severity,
        confidence: top.confidence,
        title: `${kindNote} in ${path} (${group.length} site${group.length === 1 ? '' : 's'})`,
        evidence:
          `${context} builds its argument from ${taintLabel}. ` +
          `If that value is reachable from an MCP tool argument (tools/call params), ` +
          `an attacker who can invoke the tool runs arbitrary commands with the server's privileges.${sanitizerNote} ` +
          `Snippets:\n${snippetList}${moreNote}`,
        fix: toolFix(anchor.kind),
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-shell-001',
      })
    }
    return out
  },
}

interface Verdict {
  severity: Severity
  confidence: Confidence
  hasSanitizer: boolean
}

/**
 * Returns the worst site's verdict for the file. A single critical site
 * elevates the whole file's finding. Returns null if every site is
 * suppressed (all-literal or all-test-path).
 */
function classify(sites: ShellExecCallSite[]): Verdict | null {
  let worst: Verdict | null = null
  for (const s of sites) {
    const v = classifyOne(s)
    if (!v) continue
    if (!worst || severityOrder(v.severity) > severityOrder(worst.severity)) worst = v
  }
  return worst
}

function classifyOne(s: ShellExecCallSite): Verdict | null {
  // Literal first arg is never an injection sink.
  if (s.firstArgKind === 'literal') return null
  // Test paths: slipped through the walker; drop to info only.
  if (s.area === 'test') {
    return { severity: 'info', confidence: 'low', hasSanitizer: !!s.hasSanitizer }
  }
  // Build, release, setup and command-line code: real but low priority.
  // It runs on the maintainer's or installer's machine with their own input.
  if (s.area === 'build') {
    return { severity: 'low', confidence: 'medium', hasSanitizer: !!s.hasSanitizer }
  }

  const allConst = allTaintsAreConstant(s)
  const sanitised = !!s.hasSanitizer

  if (s.area === 'handler') {
    if (sanitised) return { severity: 'high', confidence: 'medium', hasSanitizer: true }
    if (allConst) return { severity: 'low', confidence: 'medium', hasSanitizer: false }
    return { severity: 'critical', confidence: 'high', hasSanitizer: false }
  }
  // area === 'other'
  if (s.hasHandlerContextInFile) {
    if (sanitised) return { severity: 'high', confidence: 'medium', hasSanitizer: true }
    if (allConst) return { severity: 'low', confidence: 'medium', hasSanitizer: false }
    return { severity: 'high', confidence: 'medium', hasSanitizer: false }
  }
  if (sanitised) return { severity: 'medium', confidence: 'low', hasSanitizer: true }
  if (allConst) return { severity: 'info', confidence: 'low', hasSanitizer: false }
  return { severity: 'medium', confidence: 'low', hasSanitizer: false }
}

function allTaintsAreConstant(s: ShellExecCallSite): boolean {
  const sources = s.allTaintSources ?? (s.taintSource ? [s.taintSource] : [])
  if (sources.length === 0) return false
  return sources.every(isLikelyConstant)
}

/**
 * Returns true when `id` names something resolvable at import time, not
 * from a request argument. `.` member access is excluded — `JSON.stringify`
 * is a call, not a constant; `args.FILE_PATH` is a request-time member
 * access, not a module constant, even if the segment ends in `_PATH`.
 */
function isLikelyConstant(id: string): boolean {
  if (id.includes('.')) return false
  if (['JSON', 'Math', 'URL', 'Date', 'Array', 'Object', 'Buffer'].includes(id)) return false
  if (/^[A-Z][A-Z0-9_]+$/.test(id) && id.length >= 3) return true
  return /(?:_PATH|_BIN|_CMD|_EXECUTABLE|_DIR|_FILE|_SCRIPT)$/.test(id)
}

function severityOrder(s: Severity): number {
  return { critical: 5, high: 4, medium: 3, low: 2, info: 1 }[s]
}

function kindLabel(kind: ShellExecCallSite['kind']): string {
  switch (kind) {
    case 'js-exec': return 'child_process.exec'
    case 'js-spawn-shell': return 'spawn with shell'
    case 'js-exec-async': return 'execa / shelljs shell call'
    case 'js-eval': return 'eval / Function constructor'
    case 'py-subprocess': return 'subprocess with shell'
    case 'py-asyncio-shell': return 'asyncio.create_subprocess_shell'
    case 'py-os-system': return 'os.system / os.popen'
    case 'py-pty-spawn': return 'pty.spawn'
  }
}

function toolFix(kind: ShellExecCallSite['kind']): string {
  if (kind === 'js-exec' || kind === 'js-spawn-shell' || kind === 'js-exec-async') {
    return 'Switch to an argv-list API (`child_process.spawn` or `execFile` with the binary name first and arguments as discrete array elements). Do not pass tool arguments through a shell. If a shell is unavoidable (pipes, redirects), escape every interpolated value with `shell-quote` or `shellescape` and validate against a strict allow-list first.'
  }
  if (kind === 'js-eval') {
    return 'Do not evaluate strings built from tool arguments. Replace `eval` / `new Function` with a parsed grammar or a strict allow-listed operation map.'
  }
  if (kind === 'py-pty-spawn') {
    return 'Avoid `pty.spawn` for tool arguments; use `subprocess.run([...])` with an argv list and no shell.'
  }
  return 'Pass the command as a list and leave `shell=False` (the default): `subprocess.run(["git", "checkout", branch], check=True)`. For `asyncio`, use `asyncio.create_subprocess_exec(*argv)` instead of `_subprocess_shell`. If a shell is unavoidable, use `shlex.quote` on every interpolated value and validate against a strict allow-list first.'
}
