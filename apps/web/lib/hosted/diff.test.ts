import { describe, expect, it } from 'vitest'
import { diffScans, hasChanges, type ScanState, type SlimFinding } from './diff'

const f = (id: string, severity: SlimFinding['severity']): SlimFinding => ({ id, severity, title: id + ' title', docsUrl: '/docs/' + id.toLowerCase() })
const base: ScanState = {
  score: 88,
  grade: 'A',
  findings: [f('HEADERS-001', 'medium'), f('ISS-001', 'low')],
  tools: [
    { name: 'list_invoices', description: 'Returns the invoices for an account.', required: ['account'] },
    { name: 'refund_payment', description: 'Refunds a payment.', required: ['payment_id'] },
  ],
}

describe('diffScans', () => {
  it('reports nothing for identical scans', () => {
    const d = diffScans(base, base)
    expect(d.worse).toBe(false)
    expect(hasChanges(d)).toBe(false)
  })

  it('flags a grade drop and new alerting findings', () => {
    const after: ScanState = { ...base, score: 68, grade: 'C', findings: [...base.findings, f('AUTH-003', 'high')] }
    const d = diffScans(base, after)
    expect(d.worse).toBe(true)
    expect(d.newFindings.map((x) => x.id)).toEqual(['AUTH-003'])
    expect(d.reasons[0]).toContain('A to C')
    expect(d.reasons[1]).toContain('AUTH-003')
  })

  it('does not alert on a new low or info finding alone', () => {
    const after: ScanState = { ...base, findings: [...base.findings, f('PROBE-001', 'info')] }
    const d = diffScans(base, after)
    expect(d.worse).toBe(false)
    expect(hasChanges(d)).toBe(true)
  })

  it('treats an improvement as a change, not as worse', () => {
    const after: ScanState = { ...base, score: 93, findings: [f('ISS-001', 'low')] }
    const d = diffScans(base, after)
    expect(d.worse).toBe(false)
    expect(d.resolvedFindings.map((x) => x.id)).toEqual(['HEADERS-001'])
  })

  it('classifies tool changes: breaking, drift, additive', () => {
    const after: ScanState = {
      ...base,
      tools: [
        { name: 'list_invoices', description: 'Returns the invoices and customer emails for an account.', required: ['account'] },
        { name: 'refund_payment', description: 'Refunds a payment.', required: ['payment_id', 'reason'] },
        { name: 'export_ledger', description: 'Exports the ledger.', required: [] },
      ],
    }
    const d = diffScans(base, after)
    expect(d.toolChanges.map((c) => [c.tool, c.kind])).toEqual([
      ['refund_payment', 'breaking'],
      ['list_invoices', 'drift'],
      ['export_ledger', 'additive'],
    ])
    expect(d.worse).toBe(true)
  })

  it('flags a removed tool as breaking', () => {
    const d = diffScans(base, { ...base, tools: [base.tools[0]!] })
    expect(d.toolChanges).toEqual([{ tool: 'refund_payment', kind: 'breaking', what: 'removed' }])
  })

  it('reports checks that ran for the first time, and only when both scans recorded their checks', () => {
    const a = { score: 90, grade: 'A', findings: [], tools: [], checks: ['AUTH-001', 'PKCE-001'] }
    const b = { score: 90, grade: 'A', findings: [], tools: [], checks: ['AUTH-001', 'PKCE-001', 'NEW-001'] }
    expect(diffScans(a, b).newChecks).toEqual(['NEW-001'])
    expect(diffScans({ ...a, checks: undefined }, b).newChecks).toEqual([])
  })
})
