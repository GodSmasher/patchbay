import { describe, expect, it } from 'vitest'
import type { JwtAlgConfusionProbeResult, TargetSnapshot } from '../types'
import { jwtAlg002 } from './jwt-alg-002'

function snap(probe: JwtAlgConfusionProbeResult | undefined): TargetSnapshot {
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
      jwtAlgConfusion: probe,
      rawErrors: [],
    },
  }
}

describe('JWT-ALG-002', () => {
  it('does not fire when no probe was attempted', () => {
    expect(jwtAlg002.run(snap(undefined))).toEqual([])
  })

  it('does not fire when correctly rejected (401)', () => {
    const p: JwtAlgConfusionProbeResult = { attempted: true, outcome: 'rejected', httpStatus: 401, jwksUri: 'https://as.example/jwks' }
    expect(jwtAlg002.run(snap(p))).toEqual([])
  })

  it('does not fire on notApplicable (no RSA key in JWKS)', () => {
    const p: JwtAlgConfusionProbeResult = { attempted: true, outcome: 'notApplicable', jwksUri: 'https://as.example/jwks', reason: 'no RSA key in JWKS' }
    expect(jwtAlg002.run(snap(p))).toEqual([])
  })

  it('does not fire on skipped (no AS metadata)', () => {
    const p: JwtAlgConfusionProbeResult = { attempted: false, outcome: 'skipped', reason: 'no AS metadata' }
    expect(jwtAlg002.run(snap(p))).toEqual([])
  })

  it('fires critical when the server accepts an HS256-over-RSA-key forged bearer', () => {
    const p: JwtAlgConfusionProbeResult = {
      attempted: true,
      outcome: 'accepted',
      httpStatus: 200,
      jwksUri: 'https://as.example/.well-known/jwks.json',
      kidUsed: 'rsa-key-1',
    }
    const r = jwtAlg002.run(snap(p))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('critical')
    expect(r[0]!.confidence).toBe('high')
    expect(r[0]!.evidence).toContain('HS256')
    expect(r[0]!.evidence).toContain('rsa-key-1')
    expect(r[0]!.evidence).toContain('jwks.json')
    expect(r[0]!.fix).toContain('RS256')
  })

  it('fires critical without kid when none was present', () => {
    const p: JwtAlgConfusionProbeResult = {
      attempted: true,
      outcome: 'accepted',
      httpStatus: 200,
      jwksUri: 'https://as.example/jwks',
    }
    const r = jwtAlg002.run(snap(p))
    expect(r).toHaveLength(1)
    expect(r[0]!.evidence).not.toContain('"kid"')
  })

  it('fires info on inconclusive outcome', () => {
    const p: JwtAlgConfusionProbeResult = {
      attempted: true,
      outcome: 'inconclusive',
      jwksUri: 'https://as.example/jwks',
      reason: 'JWKS fetch failed or empty',
    }
    const r = jwtAlg002.run(snap(p))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
    expect(r[0]!.evidence).toContain('JWKS fetch failed')
  })

  it('does not fire on directory snapshots', () => {
    expect(jwtAlg002.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('docs URL points to the right slug', () => {
    const p: JwtAlgConfusionProbeResult = { attempted: true, outcome: 'accepted', httpStatus: 200 }
    expect(jwtAlg002.run(snap(p))[0]!.docsUrl).toContain('jwt-alg-002')
  })
})
