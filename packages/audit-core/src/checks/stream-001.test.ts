import { describe, expect, it } from 'vitest'
import type { TargetSnapshot, Transport } from '../types'
import { stream001 } from './stream-001'

function snap(transport: Transport, reachable = true): TargetSnapshot {
  return {
    kind: 'remote-url',
    target: 'https://x.example',
    capturedAt: new Date().toISOString(),
    remote: {
      url: 'https://x.example',
      reachable,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport,
      tools: [],
      rawErrors: [],
    },
  }
}

describe('STREAM-001', () => {
  it('does not fire on unreachable servers', () => {
    expect(stream001.run(snap('legacy-sse', false))).toEqual([])
  })

  it('does not fire on streamable-http transport', () => {
    expect(stream001.run(snap('streamable-http'))).toEqual([])
  })

  it('does not fire on unknown transport', () => {
    expect(stream001.run(snap('unknown'))).toEqual([])
  })

  it('fires low on legacy-sse transport', () => {
    const r = stream001.run(snap('legacy-sse'))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('low')
    expect(r[0]!.confidence).toBe('high')
    expect(r[0]!.evidence).toContain('legacy SSE')
    expect(r[0]!.evidence).toContain('2025-06-18')
    expect(r[0]!.fix).toContain('Streamable-HTTP')
  })

  it('does not fire on directory snapshots', () => {
    expect(stream001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('docs URL points to the right slug', () => {
    const r = stream001.run(snap('legacy-sse'))
    expect(r[0]!.docsUrl).toContain('stream-001')
  })
})
