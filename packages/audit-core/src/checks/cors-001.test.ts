import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { cors001 } from './cors-001'

function snap(headers: Record<string, string> | undefined): TargetSnapshot {
  return {
    kind: 'remote-url',
    target: 'https://x.example',
    capturedAt: new Date().toISOString(),
    remote: {
      url: 'https://x.example',
      reachable: true,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: [],
      responseHeaders: headers,
      rawErrors: [],
    },
  }
}

describe('CORS-001', () => {
  it('does not fire when no response headers were captured', () => {
    expect(cors001.run(snap(undefined))).toEqual([])
  })

  it('does not fire on a clean CORS configuration', () => {
    expect(
      cors001.run(
        snap({
          'access-control-allow-origin': 'https://app.example.com',
          'access-control-allow-credentials': 'true',
          'access-control-allow-headers': 'content-type, authorization',
          'access-control-allow-methods': 'POST, OPTIONS',
        }),
      ),
    ).toEqual([])
  })

  it('fires on Access-Control-Allow-Origin: null', () => {
    const r = cors001.run(snap({ 'access-control-allow-origin': 'null' }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('high')
    expect(r[0]!.title).toContain('sandbox-bypass')
    expect(r[0]!.evidence).toContain('null')
    expect(r[0]!.evidence).toContain('sandboxed iframe')
  })

  it('fires on wildcard headers with credentials', () => {
    const r = cors001.run(
      snap({
        'access-control-allow-headers': '*',
        'access-control-allow-credentials': 'true',
      }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.title).toContain('wildcard headers')
  })

  it('does not fire on wildcard headers without credentials', () => {
    expect(
      cors001.run(
        snap({
          'access-control-allow-headers': '*',
        }),
      ),
    ).toEqual([])
  })

  it('fires on wildcard methods with credentials', () => {
    const r = cors001.run(
      snap({
        'access-control-allow-methods': '*',
        'access-control-allow-credentials': 'true',
      }),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.title).toContain('wildcard methods')
  })

  it('fires multiple findings when several patterns stack', () => {
    const r = cors001.run(
      snap({
        'access-control-allow-origin': 'null',
        'access-control-allow-headers': '*',
        'access-control-allow-methods': '*',
        'access-control-allow-credentials': 'true',
      }),
    )
    expect(r).toHaveLength(3)
    const titles = r.map((f) => f.title).join('|')
    expect(titles).toContain('sandbox-bypass')
    expect(titles).toContain('wildcard headers')
    expect(titles).toContain('wildcard methods')
  })

  it('credentials value is case-insensitive true', () => {
    const r = cors001.run(
      snap({
        'access-control-allow-headers': '*',
        'access-control-allow-credentials': 'TRUE',
      }),
    )
    expect(r).toHaveLength(1)
  })

  it('does not fire on directory snapshots', () => {
    expect(cors001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('docs URL points to the right slug', () => {
    const r = cors001.run(snap({ 'access-control-allow-origin': 'null' }))
    expect(r[0]!.docsUrl).toContain('cors-001')
  })
})
