import type { SlimFinding } from './diff'

/**
 * A finding as a prompt the owner can paste into their coding agent. Built
 * only from what the scan recorded, so it says nothing we did not observe.
 */
export function fixPrompt(f: SlimFinding, endpointUrl: string): string {
  const lines = [
    `Fix this security finding in our MCP server (${endpointUrl}).`,
    '',
    `Finding: ${f.id} — ${f.title} (severity: ${f.severity})`,
  ]
  if (f.evidence) lines.push('', 'What the scanner observed:', f.evidence)
  const fix = f.remediation || f.fix
  if (fix) lines.push('', 'Recommended fix:', fix)
  if (f.reproductionSteps) lines.push('', 'How to verify the fix:', f.reproductionSteps)
  lines.push(
    '',
    `Reference: ${f.docsUrl}`,
    '',
    'Find the code responsible in this repository, make the smallest change that fixes it, and explain what you changed. Do not weaken or remove existing authentication or validation.',
  )
  return lines.join('\n')
}
