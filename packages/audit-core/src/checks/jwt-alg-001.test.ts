import { describe, expect, it } from 'vitest'
import type { JwtAlgNoneProbeResult, TargetSnapshot } from '../types'
import { jwtAlg001 } from './jwt-alg-001'

function snap(probe: JwtAlgNoneProbeResult | undefined): TargetSnapshot {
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
      authRequired: true,
      acceptedAuthHeader: 'bearer',
      transport: 'streamable-http',
      tools: [],
      jwtAlgNone: probe,
      rawErrors: [],
    },
  }
}

describe('JWT-ALG-001', () => {
  it('does not fire when no probe was attempted', () => {
    expect(jwtAlg001.run(snap(undefined))).toEqual([])
  })

  it('does not fire when the server correctly rejected (401)', () => {
    const p: JwtAlgNoneProbeResult = { attempted: true, outcome: 'rejected', httpStatus: 401 }
    expect(jwtAlg001.run(snap(p))).toEqual([])
  })

  it('does not fire when the server correctly rejected (403)', () => {
    const p: JwtAlgNoneProbeResult = { attempted: true, outcome: 'rejected', httpStatus: 403 }
    expect(jwtAlg001.run(snap(p))).toEqual([])
  })

  it('does not fire when the probe decided not applicable (public server)', () => {
    const p: JwtAlgNoneProbeResult = { attempted: false, outcome: 'notApplicable', reason: 'server does not require auth' }
    expect(jwtAlg001.run(snap(p))).toEqual([])
  })

  it('fires critical when the server accepts an alg=none forged bearer', () => {
    const p: JwtAlgNoneProbeResult = { attempted: true, outcome: 'accepted', httpStatus: 200 }
    const r = jwtAlg001.run(snap(p))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('critical')
    expect(r[0]!.confidence).toBe('high')
    expect(r[0]!.evidence).toContain('alg":"none"')
    expect(r[0]!.evidence).toContain('RFC 9068')
    expect(r[0]!.fix).toContain('allowlist')
  })

  it('fires info on inconclusive outcome', () => {
    const p: JwtAlgNoneProbeResult = { attempted: true, outcome: 'inconclusive', httpStatus: 500, reason: 'HTTP 500 without a tools/list result' }
    const r = jwtAlg001.run(snap(p))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
    expect(r[0]!.evidence).toContain('HTTP 500')
  })

  it('does not fire on directory snapshots', () => {
    expect(jwtAlg001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('docs URL points to the right slug', () => {
    const p: JwtAlgNoneProbeResult = { attempted: true, outcome: 'accepted', httpStatus: 200 }
    expect(jwtAlg001.run(snap(p))[0]!.docsUrl).toContain('jwt-alg-001')
  })
})
