import { describe, expect, it } from 'vitest'
import type { TargetSnapshot, ToolDescriptor } from '../types'
import { audit001 } from './audit-001'

function snap(opts: {
  tools: ToolDescriptor[]
  headers: Record<string, string> | undefined
  reachable?: boolean
}): TargetSnapshot {
  return {
    kind: 'remote-url',
    target: 'https://x.example',
    capturedAt: new Date().toISOString(),
    remote: {
      url: 'https://x.example',
      reachable: opts.reachable ?? true,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: opts.tools,
      responseHeaders: opts.headers,
      rawErrors: [],
    },
  }
}

const tool = (name: string): ToolDescriptor => ({ name, description: '', inputSchema: {} })

describe('AUDIT-001', () => {
  it('does not fire on unreachable servers', () => {
    expect(audit001.run(snap({ tools: [tool('send_payment')], headers: {}, reachable: false }))).toEqual([])
  })

  it('does not fire when no response headers were captured', () => {
    expect(audit001.run(snap({ tools: [tool('send_payment')], headers: undefined }))).toEqual([])
  })

  it('does not fire on read-only tool catalogs', () => {
    expect(
      audit001.run(
        snap({
          tools: [tool('get_user'), tool('list_projects'), tool('search_docs')],
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ).toEqual([])
  })

  it('does not fire when x-request-id is present', () => {
    expect(
      audit001.run(
        snap({
          tools: [tool('send_payment'), tool('delete_user')],
          headers: { 'content-type': 'application/json', 'x-request-id': 'abc123' },
        }),
      ),
    ).toEqual([])
  })

  it('does not fire when traceparent is present (W3C Trace Context)', () => {
    expect(
      audit001.run(
        snap({
          tools: [tool('transfer_funds')],
          headers: { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' },
        }),
      ),
    ).toEqual([])
  })

  it('does not fire when cf-ray is present (Cloudflare correlation)', () => {
    expect(
      audit001.run(
        snap({
          tools: [tool('send_email')],
          headers: { 'cf-ray': '85f1234567890abc-FRA' },
        }),
      ),
    ).toEqual([])
  })

  it('fires medium on heavy-write tools with no trace header', () => {
    const r = audit001.run(
      snap({
        tools: [tool('delete_user'), tool('send_payment')],
        headers: { 'content-type': 'application/json', server: 'nginx' },
      }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('medium')
    expect(r[0]!.confidence).toBe('medium')
    expect(r[0]!.evidence).toContain('heavy-write tool')
    expect(r[0]!.fix).toContain('x-request-id')
    expect(r[0]!.fix).toContain('traceparent')
  })

  it('fires low on scaffolding-only writes with no trace header', () => {
    const r = audit001.run(
      snap({
        tools: [tool('start_app'), tool('run_example')],
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('low')
    expect(r[0]!.evidence).toContain('write-shaped tool')
  })

  it('does not fire when tools list is empty', () => {
    expect(audit001.run(snap({ tools: [], headers: { 'content-type': 'application/json' } }))).toEqual([])
  })

  it('does not fire on directory snapshots', () => {
    expect(audit001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('docs URL points to the right slug', () => {
    const r = audit001.run(
      snap({
        tools: [tool('delete_record')],
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(r[0]!.docsUrl).toContain('audit-001')
  })

  it('header match is case-insensitive via the probe lowercasing', () => {
    // The probe already lowercases header keys (remote.ts:294). We only
    // receive lowercase keys here; this test documents that contract.
    expect(
      audit001.run(
        snap({
          tools: [tool('send_payment')],
          headers: { 'x-request-id': 'id-1' },
        }),
      ),
    ).toEqual([])
  })
})
