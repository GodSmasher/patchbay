/**
 * What changed between two scans of the same endpoint. Pure: no I/O, so it
 * is unit-tested in diff.test.ts and reused by the page and the alert mail.
 */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info'

export interface SlimFinding {
  id: string
  severity: Severity
  title: string
  docsUrl: string
  verification?: string
  fix?: string
  /** What the scan actually saw. Optional: scans stored before this field existed lack it. */
  evidence?: string
  remediation?: string
  reproductionSteps?: string
}

export interface SlimTool {
  name: string
  description: string
  required: string[]
  /** Every declared parameter. Optional: older stored scans only have `required`. */
  params?: Array<{ name: string; type: string }>
}

export interface ScanState {
  score: number
  grade: string
  findings: SlimFinding[]
  tools: SlimTool[]
  /** Ids of the checks that ran. Optional: scans stored before this field existed lack it. */
  checks?: string[]
}

export type ToolChangeKind = 'breaking' | 'drift' | 'additive'

export interface ToolChange {
  tool: string
  kind: ToolChangeKind
  what: 'removed' | 'required-added' | 'description' | 'added' | 'required-removed'
  detail?: string
  before?: string
  after?: string
}

export interface ScanDiff {
  scoreBefore: number
  scoreAfter: number
  gradeBefore: string
  gradeAfter: string
  newFindings: SlimFinding[]
  resolvedFindings: SlimFinding[]
  toolChanges: ToolChange[]
  /** Checks that ran for the first time in this scan (the scanner gained them since the last one). */
  newChecks?: string[]
  /** True when the endpoint is in a worse place than last time. */
  worse: boolean
  /** Short reasons, most important first — used as the alert's bullet list. */
  reasons: string[]
}

const ALERTING: Severity[] = ['critical', 'high', 'medium']

export function diffScans(before: ScanState, after: ScanState): ScanDiff {
  const beforeIds = new Set(before.findings.map((f) => f.id))
  const afterIds = new Set(after.findings.map((f) => f.id))
  const newFindings = after.findings.filter((f) => !beforeIds.has(f.id))
  const resolvedFindings = before.findings.filter((f) => !afterIds.has(f.id))

  const toolChanges: ToolChange[] = []
  const beforeTools = new Map(before.tools.map((t) => [t.name, t]))
  const afterTools = new Map(after.tools.map((t) => [t.name, t]))
  for (const [name, prev] of beforeTools) {
    const cur = afterTools.get(name)
    if (!cur) {
      toolChanges.push({ tool: name, kind: 'breaking', what: 'removed' })
      continue
    }
    const added = cur.required.filter((r) => !prev.required.includes(r))
    const removed = prev.required.filter((r) => !cur.required.includes(r))
    if (added.length) toolChanges.push({ tool: name, kind: 'breaking', what: 'required-added', detail: added.join(', ') })
    if (removed.length) toolChanges.push({ tool: name, kind: 'additive', what: 'required-removed', detail: removed.join(', ') })
    if (prev.description.trim() !== cur.description.trim()) {
      toolChanges.push({ tool: name, kind: 'drift', what: 'description', before: prev.description, after: cur.description })
    }
  }
  for (const name of afterTools.keys()) {
    if (!beforeTools.has(name)) toolChanges.push({ tool: name, kind: 'additive', what: 'added' })
  }
  const order: Record<ToolChangeKind, number> = { breaking: 0, drift: 1, additive: 2 }
  toolChanges.sort((a, b) => order[a.kind] - order[b.kind] || a.tool.localeCompare(b.tool))

  const reasons: string[] = []
  if (after.grade !== before.grade && after.score < before.score) {
    reasons.push(`Grade dropped from ${before.grade} to ${after.grade} (score ${before.score} → ${after.score}).`)
  } else if (after.score < before.score) {
    reasons.push(`Score dropped from ${before.score} to ${after.score}.`)
  }
  for (const f of newFindings.filter((f) => ALERTING.includes(f.severity))) {
    reasons.push(`New ${f.severity} finding ${f.id}: ${f.title}`)
  }
  const breaking = toolChanges.filter((c) => c.kind === 'breaking')
  for (const c of breaking) {
    reasons.push(
      c.what === 'removed'
        ? `Tool ${c.tool} was removed.`
        : `Tool ${c.tool} has a new required parameter: ${c.detail}.`,
    )
  }
  const drift = toolChanges.filter((c) => c.kind === 'drift')
  if (drift.length) reasons.push(`${drift.length} tool description${drift.length === 1 ? '' : 's'} changed: ${drift.map((c) => c.tool).join(', ')}.`)

  // Only comparable when both scans recorded which checks ran.
  const newChecks = before.checks && after.checks ? after.checks.filter((id) => !before.checks!.includes(id)) : []

  return {
    newChecks,
    scoreBefore: before.score,
    scoreAfter: after.score,
    gradeBefore: before.grade,
    gradeAfter: after.grade,
    newFindings,
    resolvedFindings,
    toolChanges,
    worse: reasons.length > 0,
    reasons,
  }
}

export function hasChanges(d: ScanDiff): boolean {
  return d.newFindings.length > 0 || d.resolvedFindings.length > 0 || d.toolChanges.length > 0 || d.scoreBefore !== d.scoreAfter
}
