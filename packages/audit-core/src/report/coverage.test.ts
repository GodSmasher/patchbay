import { describe, expect, it } from 'vitest'
import type { AuditReport, Finding, RemoteProbe, ToolDescriptor } from '../types'
import { renderMarkdown } from './markdown'
import { renderTerminal } from './terminal'
import { describeCoverage } from './coverage'

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: 'AUTH-001',
    severity: 'critical',
    confidence: 'high',
    title: 'No authentication required',
    evidence: 'tools/list returned 6 tool(s) without credentials.',
    fix: 'Require OAuth 2.1.',
    docsUrl: 'https://patchbay-mcp.dev/audit/docs/auth-001',
    verification: 'runtime-verified',
    affectedComponents: ['https://mcp.example.com/mcp'],
    reproductionSteps: 'POST tools/list without Authorization.',
    remediation: 'Require a valid bearer on every MCP call.',
    ...overrides,
  }
}

function report(findings: Finding[], remote: Partial<RemoteProbe>): AuditReport {
  const summary = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
  for (const f of findings) summary[f.severity]++
  return {
    target: 'https://mcp.example.com/mcp',
    kind: 'remote-url',
    findings,
    summary,
    durationMs: 1,
    capturedAt: '2026-12-30T00:00:00Z',
    snapshot: {
      kind: 'remote-url',
      target: 'https://mcp.example.com/mcp',
      capturedAt: '2026-12-30T00:00:00Z',
      remote: {
        url: 'https://mcp.example.com/mcp',
        reachable: true,
        usesTls: true,
        transport: 'streamable-http',
        initializeOk: true,
        toolsListOk: true,
        authRequired: false,
        acceptedAuthHeader: 'none',
        tools: [{ name: 'get_page', description: 'Returns one page.' }],
        originValidation: 'unknown',
        redirectLocalhostInconsistent: false,
        rawErrors: [],
        ...remote,
      },
    },
  } as unknown as AuditReport
}

const tool = (name: string, description?: string): ToolDescriptor => ({ name, description })

describe('tools that can appear after the first list', () => {
  it('says so when the server advertises tools.listChanged', () => {
    const coverage = describeCoverage(
      report([], { advertisedCapabilities: { tools: { listChanged: true } } }).snapshot,
    )

    expect(coverage.notChecked).toHaveLength(1)
    expect(coverage.notChecked[0]).toContain('tools.listChanged')
    expect(coverage.notChecked[0]).toContain('more tools can appear after the first list')
  })

  it('says so when a tool says it adds more tools', () => {
    const coverage = describeCoverage(
      report([], {
        tools: [tool('get_page'), tool('load_more_tools', 'Loads further tools for this session.')],
      }).snapshot,
    )

    expect(coverage.notChecked).toHaveLength(1)
    expect(coverage.notChecked[0]).toContain('`load_more_tools`')
    expect(coverage.notChecked[0]).toContain('never calls a tool')
  })

  it('keeps quiet for an ordinary server, and still says the report is clean', () => {
    const ordinary = report([], { advertisedCapabilities: { tools: {} }, tools: [tool('get_page')] })
    expect(describeCoverage(ordinary.snapshot).notChecked).toEqual([])

    expect(renderTerminal(ordinary, { color: false, showCta: false })).toContain('all clean')
    expect(renderMarkdown(ordinary)).toContain('No findings.')
  })

  it('does not print "all clean" for a server that can add tools later', () => {
    const late = report([], { advertisedCapabilities: { tools: { listChanged: true } } })

    const text = renderTerminal(late, { color: false, showCta: false })
    expect(text).not.toContain('all clean')
    expect(text).toContain('tools.listChanged')

    const md = renderMarkdown(late)
    expect(md).not.toContain('all clean')
    expect(md).not.toContain('No findings.')
    expect(md).toContain('No findings in what was checked.')
    expect(md).toContain('tools.listChanged')
  })
})
