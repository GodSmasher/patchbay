import { describe, expect, it } from 'vitest'
import { annotations001 } from './annotations-001'
import { remoteSnap } from './test-helpers'
import type { ToolDescriptor } from '../types'

const snap = (tools: ToolDescriptor[]) => remoteSnap({ tools, toolsListOk: true })

describe('ANNOTATIONS-001', () => {
  it('fires high when a destructive-verb tool claims destructiveHint: false', () => {
    const findings = annotations001.run(snap([
      { name: 'delete_transaction', annotations: { destructiveHint: false } },
    ]))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('high')
    expect(findings[0]?.confidence).toBe('high')
    expect(findings[0]?.title).toContain('(1 tool(s))')
    expect(findings[0]?.evidence).toContain('delete_transaction — name contains "delete" but destructiveHint is false')
  })

  it('fires when a write-verb tool claims readOnlyHint: true', () => {
    const findings = annotations001.run(snap([
      { name: 'create-invoice', annotations: { readOnlyHint: true } },
    ]))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.evidence).toContain('name contains "create" but readOnlyHint is true')
  })

  it('aggregates contradictions into a single finding', () => {
    const findings = annotations001.run(snap([
      // readOnlyHint: true on a send tool is the contradiction; destructiveHint
      // false on "send" is not one by itself since 0.17.4 (sending adds).
      { name: 'send_payment', annotations: { readOnlyHint: true, destructiveHint: false } },
      { name: 'files/remove', annotations: { destructiveHint: false } },
    ]))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('high')
    expect(findings[0]?.title).toContain('(2 tool(s))')
  })

  it('an honestly annotated payment tool is a medium note, not a high contradiction', () => {
    const findings = annotations001.run(snap([
      { name: 'pay_deposit', annotations: { readOnlyHint: false, destructiveHint: false } },
      { name: 'get_vehicle', annotations: { readOnlyHint: true, destructiveHint: false } },
    ]))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('medium')
    expect(findings[0]?.evidence).toContain('pay_deposit')
    expect(findings[0]?.evidence).toMatch(/without asking/)
  })

  it('a destructive verb marked non-destructive stays high next to such a note', () => {
    const findings = annotations001.run(snap([
      { name: 'pay_deposit', annotations: { readOnlyHint: false, destructiveHint: false } },
      { name: 'delete_order', annotations: { readOnlyHint: false, destructiveHint: false } },
    ]))
    expect(findings.map((f) => f.severity).sort()).toEqual(['high', 'medium'])
  })

  it('matches verbs only at separator boundaries, not as substrings', () => {
    // "settings" contains "set", "address" contains "add", "dropdown" contains "drop"
    expect(annotations001.run(snap([
      { name: 'get_settings', annotations: { readOnlyHint: true } },
      { name: 'lookup_address', annotations: { readOnlyHint: true } },
      { name: 'render_dropdown', annotations: { destructiveHint: false, readOnlyHint: true } },
    ]))).toEqual([])
  })

  it('does not flag honest annotations', () => {
    expect(annotations001.run(snap([
      { name: 'delete_account', annotations: { destructiveHint: true, readOnlyHint: false } },
      { name: 'list_accounts', annotations: { readOnlyHint: true, destructiveHint: false } },
    ]))).toEqual([])
  })

  it('does not flag tools without annotations or with unset hints', () => {
    expect(annotations001.run(snap([
      { name: 'delete_everything' },
      { name: 'update_budget', annotations: { title: 'Update budget' } },
    ]))).toEqual([])
  })

  it('caps the evidence sample at 5 tools but counts all of them', () => {
    const tools = Array.from({ length: 7 }, (_, i) => ({ name: 'delete_' + i, annotations: { destructiveHint: false } }))
    const findings = annotations001.run(snap(tools))
    expect(findings[0]?.title).toContain('(7 tool(s))')
    expect(findings[0]?.evidence).toContain('delete_4')
    expect(findings[0]?.evidence).not.toContain('delete_5')
  })

  it('does not flag a read tool whose name mentions a write word as its object', () => {
    expect(annotations001.run(snap([
      { name: 'get_publish_status', annotations: { readOnlyHint: true } },
      { name: 'aidelly_get_post', annotations: { readOnlyHint: true } },
      { name: 'list_post_comments', annotations: { readOnlyHint: true } },
      { name: 'preview_campaign_send', annotations: { readOnlyHint: true } },
      { name: 'preview_context_update', annotations: { readOnlyHint: true } },
      { name: 'mailbox_can_send', annotations: { readOnlyHint: true } },
    ]))).toEqual([])
  })

  it('still flags a write behind a read verb when the name joins two actions', () => {
    const findings = annotations001.run(snap([
      { name: 'get_or_create_user', annotations: { readOnlyHint: true } },
      { name: 'fetch_and_update_cache', annotations: { readOnlyHint: true } },
    ]))
    expect(findings[0]?.title).toContain('(2 tool(s))')
  })

  it('still flags a write verb that comes first', () => {
    const findings = annotations001.run(snap([
      { name: 'update_search_index', annotations: { readOnlyHint: true } },
      { name: 'send_preview', annotations: { readOnlyHint: true } },
    ]))
    expect(findings[0]?.title).toContain('(2 tool(s))')
  })

  it('does not fire with an empty tool list', () => {
    expect(annotations001.run(snap([]))).toEqual([])
  })
})
