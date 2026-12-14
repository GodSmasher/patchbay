import { describe, expect, it } from 'vitest'
import type { TargetSnapshot, ToolDescriptor } from '../types'
import { rate001 } from './rate-001'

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

describe('RATE-001', () => {
  it('does not fire on unreachable servers', () => {
    expect(rate001.run(snap({ tools: [tool('send_email')], headers: {}, reachable: false }))).toEqual([])
  })

  it('does not fire when no response headers were captured', () => {
    expect(rate001.run(snap({ tools: [tool('send_email')], headers: undefined }))).toEqual([])
  })

  it('does not fire on read-only tool catalogs', () => {
    expect(
      rate001.run(
        snap({
          tools: [tool('get_user'), tool('search_docs')],
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ).toEqual([])
  })

  it('does not fire when ratelimit-limit is present', () => {
    expect(
      rate001.run(
        snap({
          tools: [tool('send_email')],
          headers: { 'ratelimit-limit': '100' },
        }),
      ),
    ).toEqual([])
  })

  it('does not fire when x-ratelimit-remaining is present', () => {
    expect(
      rate001.run(
        snap({
          tools: [tool('send_email')],
          headers: { 'x-ratelimit-remaining': '42' },
        }),
      ),
    ).toEqual([])
  })

  it('does not fire when retry-after is present', () => {
    expect(
      rate001.run(
        snap({
          tools: [tool('send_email')],
          headers: { 'retry-after': '30' },
        }),
      ),
    ).toEqual([])
  })

  it('fires low on heavy-write tools with no rate-limit header', () => {
    const r = rate001.run(
      snap({
        tools: [tool('delete_user'), tool('send_email')],
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('low')
    expect(r[0]!.confidence).toBe('medium')
    expect(r[0]!.evidence).toContain('heavy-write tool')
    expect(r[0]!.fix).toContain('ratelimit-limit')
  })

  it('fires info on scaffolding-only writes with no rate-limit header', () => {
    const r = rate001.run(
      snap({
        tools: [tool('start_app'), tool('run_example')],
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
    expect(r[0]!.evidence).toContain('scaffolding')
  })

  it('does not fire when tools list is empty', () => {
    expect(rate001.run(snap({ tools: [], headers: { 'content-type': 'application/json' } }))).toEqual([])
  })

  it('does not fire on directory snapshots', () => {
    expect(rate001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('docs URL points to the right slug', () => {
    const r = rate001.run(
      snap({ tools: [tool('delete_user')], headers: { 'content-type': 'application/json' } }),
    )
    expect(r[0]!.docsUrl).toContain('rate-001')
  })
})
