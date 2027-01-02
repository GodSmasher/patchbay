import type { AuditReport, TargetSnapshot, ToolDescriptor } from '../types'

/**
 * What a scan did NOT see. "0 findings" is only a statement about the
 * parts that were checked; a report must not print "all clean" for a
 * server whose tools were never shown, or for a target that never
 * started. Renderers print these lines next to the summary.
 *
 * `evaluated` is false when nothing about the target was observed at all
 * (unreachable URL, command that did not start). Such a report has no
 * result to summarise.
 */
export interface Coverage {
  evaluated: boolean
  /** Each entry is one sentence: what was not checked, and why. */
  notChecked: string[]
}

export function describeCoverage(snapshot: TargetSnapshot | undefined): Coverage {
  const notChecked: string[] = []
  if (!snapshot) return { evaluated: true, notChecked }

  const r = snapshot.remote
  if (snapshot.kind === 'remote-url' || snapshot.kind === 'patchbay-connector') {
    // A report stored without its probe says nothing about coverage.
    if (!r) return { evaluated: true, notChecked }
    if (!r.reachable) {
      return { evaluated: false, notChecked: ['the server: no MCP server answered at this address'] }
    }
    if (!r.toolsListOk) {
      const why = r.toolsListError
        ? `tools/list was refused (${oneLine(r.toolsListError, 120)})`
        : r.authRequired
          ? 'the tool list is closed without credentials'
          : r.transport === 'legacy-sse'
            ? 'the tool list is not read over the legacy SSE transport'
            : 'tools/list was not answered'
      notChecked.push(`tools, tool descriptions, annotations and tool calls: ${why}`)
    } else if (r.toolsListIncomplete) {
      notChecked.push(`tools after page ${r.toolsListIncomplete.pagesRead} of the tool list: ${oneLine(r.toolsListIncomplete.reason, 160)}`)
    } else {
      const late = lateToolsNote(r.advertisedCapabilities, r.tools)
      if (late) notChecked.push(late)
    }
    return { evaluated: true, notChecked }
  }

  const s = snapshot.stdio
  if (snapshot.kind === 'stdio-command' || snapshot.kind === 'local-command') {
    if (!s) return { evaluated: true, notChecked }
    if (!s.initializeOk && !s.toolsListOk) {
      const why = !s.spawned ? 'the command did not start' : 'the command started but did not answer as an MCP server'
      return { evaluated: false, notChecked: [`the server: ${why}`] }
    }
    if (!s.toolsListOk) {
      notChecked.push(`tools, tool descriptions and annotations: ${s.toolsListError ? `tools/list was refused (${oneLine(s.toolsListError, 120)})` : 'tools/list was not answered'}`)
    } else if (s.toolsListIncomplete) {
      notChecked.push(`tools after page ${s.toolsListIncomplete.pagesRead} of the tool list: ${oneLine(s.toolsListIncomplete.reason, 160)}`)
    } else {
      const late = lateToolsNote(undefined, s.tools)
      if (late) notChecked.push(late)
    }
  }
  return { evaluated: true, notChecked }
}

export function reportCoverage(report: Pick<AuditReport, 'snapshot'>): Coverage {
  return describeCoverage(report.snapshot)
}

/**
 * A server can add tools after the first tools/list: it advertises
 * `capabilities.tools.listChanged`, or a tool it did show says it loads,
 * enables or unlocks more. The scan reads the first list and never calls a
 * tool, so the tools that appear afterwards were never seen, and a report
 * that stayed silent would call a partly seen server clean.
 */
const LATE_TOOL_CAPABILITY =
  'more tools can appear after the first list: the server advertises tools.listChanged, and the scan reads the list once without calling a tool'
const LATE_TOOL_WORDING =
  /\b(load|loads|loading|enable|enables|enabling|unlock|unlocks|unlocking|activate|activates|activating|install|installs|installing|discover|discovers|discovering)\b[^.]{0,60}\b(tools?|packs?|catalogs?|catalogues?|capabilities)\b/i

function lateToolsNote(
  capabilities: Record<string, unknown> | undefined,
  tools: readonly ToolDescriptor[] | undefined,
): string | undefined {
  const toolsCapability = capabilities?.tools
  if (
    typeof toolsCapability === 'object' &&
    toolsCapability !== null &&
    (toolsCapability as { listChanged?: unknown }).listChanged === true
  ) {
    return LATE_TOOL_CAPABILITY
  }
  const loader = tools?.find((tool) => LATE_TOOL_WORDING.test(`${tool.name} ${tool.description ?? ''}`))
  if (loader) {
    return (
      `more tools can appear after the first list: \`${oneLine(loader.name, 60)}\` says it adds ` +
      'further tools, and the scan never calls a tool'
    )
  }
  return undefined
}

/**
 * Text that came from the scanned server (tool names, descriptions, error
 * bodies) ends up in findings. It is untrusted. Before 0.17.3 it was
 * printed as it was: a tool name with terminal escape codes could clear
 * the screen, and one with line breaks could add its own heading to the
 * Markdown report. Both sanitizers are applied to every finding field by
 * the renderers.
 */

/** Removes control characters so text cannot drive a terminal. */
export function sanitizeForTerminal(s: string): string {
  return String(s)
    // CSI / OSC and other escape sequences, shown as a visible marker.
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '\u241b')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, '\u241b')
    // Every remaining C0 / C1 control character except tab and newline,
    // and the Unicode bidi overrides that reorder what is displayed.
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '\u241b')
    .replace(/[\u202a-\u202e\u2066-\u2069]/g, '')
}

/** One line, no control characters. */
export function oneLine(s: string, max = 0): string {
  const flat = sanitizeForTerminal(s).replace(/\s+/g, ' ').trim()
  return max > 0 && flat.length > max ? flat.slice(0, max - 1) + '…' : flat
}

/**
 * Makes server text safe inside a Markdown document: no control
 * characters, no line that can start a heading, list, quote, table, code
 * fence or HTML block, and no raw HTML.
 */
export function sanitizeForMarkdown(s: string, opts: { inline?: boolean } = {}): string {
  let out = sanitizeForTerminal(s).replace(/\r\n?/g, '\n')
  if (opts.inline) out = out.replace(/\s*\n\s*/g, ' ')
  out = out.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return out
    .split('\n')
    .map((line) => line
      // A line break inside server text must not open a block element.
      .replace(/^(\s*)(#{1,6}\s|[-*+]\s|\d+[.)]\s|={3,}\s*$|-{3,}\s*$|\|)/, '$1\\$2')
      .replace(/```/g, '\\`\\`\\`')
      .replace(/~~~/g, '\\~\\~\\~'))
    .join('\n')
}
