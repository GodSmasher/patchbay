import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { cache001, isNoStore, isCredentialAdjacent } from './cache-001'

function snap(opts: {
  reachable?: boolean
  headers?: Record<string, string>
  wwwAuth?: string
  oauthAuthServer?: Record<string, unknown>
  oauthProtectedResource?: Record<string, unknown>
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
      authRequired: !!opts.wwwAuth,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: [],
      rawErrors: [],
      responseHeaders: opts.headers,
      invalidTokenWwwAuthenticate: opts.wwwAuth,
      oauthAuthServer: opts.oauthAuthServer,
      oauthProtectedResource: opts.oauthProtectedResource,
    },
  }
}

describe('CACHE-001', () => {
  it('does not fire when unreachable', () => {
    expect(cache001.run(snap({ reachable: false, wwwAuth: 'Bearer' }))).toEqual([])
  })

  it('does not fire without credentials-adjacent signals', () => {
    expect(cache001.run(snap({ headers: {} }))).toEqual([])
    expect(cache001.run(snap({ headers: { 'content-type': 'application/json' } }))).toEqual([])
  })

  it('fires on WWW-Authenticate: Bearer without Cache-Control', () => {
    const findings = cache001.run(snap({ wwwAuth: 'Bearer realm="mcp"', headers: {} }))
    expect(findings).toHaveLength(1)
    expect(findings[0]!.severity).toBe('low')
    expect(findings[0]!.evidence).toContain('WWW-Authenticate')
    expect(findings[0]!.evidence).toContain('absent')
  })

  it('fires on WWW-Authenticate from responseHeaders (not just invalidTokenWwwAuthenticate)', () => {
    const findings = cache001.run(
      snap({ headers: { 'www-authenticate': 'Bearer realm="mcp"' } }),
    )
    expect(findings).toHaveLength(1)
  })

  it('fires on oauthAuthServer metadata without Cache-Control', () => {
    const findings = cache001.run(snap({ oauthAuthServer: { issuer: 'https://as.example' }, headers: {} }))
    expect(findings).toHaveLength(1)
    expect(findings[0]!.evidence).toContain('oauthAuthServer')
  })

  it('fires on oauthProtectedResource metadata without Cache-Control', () => {
    const findings = cache001.run(snap({ oauthProtectedResource: { resource: 'https://rs.example' }, headers: {} }))
    expect(findings).toHaveLength(1)
  })

  it('fires when Cache-Control exists but is not no-store', () => {
    const findings = cache001.run(
      snap({ wwwAuth: 'Bearer', headers: { 'cache-control': 'max-age=3600, public' } }),
    )
    expect(findings).toHaveLength(1)
    expect(findings[0]!.evidence).toContain('max-age=3600')
  })

  it('does NOT fire when Cache-Control contains no-store', () => {
    expect(cache001.run(snap({ wwwAuth: 'Bearer', headers: { 'cache-control': 'no-store' } }))).toEqual([])
    expect(cache001.run(snap({ wwwAuth: 'Bearer', headers: { 'cache-control': 'no-store, no-cache' } }))).toEqual([])
    expect(cache001.run(snap({ wwwAuth: 'Bearer', headers: { 'cache-control': 'private, no-store, max-age=0' } }))).toEqual([])
  })

  it('does NOT fire when WWW-Authenticate is a non-Bearer scheme', () => {
    expect(cache001.run(snap({ wwwAuth: 'Basic realm="x"', headers: {} }))).toEqual([])
  })

  it('isNoStore parser is case- and whitespace-tolerant', () => {
    expect(isNoStore('No-Store')).toBe(true)
    expect(isNoStore('  NO-STORE  ')).toBe(true)
    expect(isNoStore('private,  no-store,max-age=0')).toBe(true)
    expect(isNoStore('no-cache')).toBe(false)
    expect(isNoStore('')).toBe(false)
    expect(isNoStore(undefined)).toBe(false)
  })

  it('isCredentialAdjacent short-circuits on each signal', () => {
    expect(isCredentialAdjacent({ invalidTokenWwwAuthenticate: 'Bearer' }).yes).toBe(true)
    expect(isCredentialAdjacent({ responseHeaders: { 'www-authenticate': 'Bearer realm=x' } }).yes).toBe(true)
    expect(isCredentialAdjacent({ oauthAuthServer: { issuer: 'x' } }).yes).toBe(true)
    expect(isCredentialAdjacent({ oauthProtectedResource: { r: 'x' } }).yes).toBe(true)
    expect(isCredentialAdjacent({ oauthAuthServer: {} }).yes).toBe(false)
    expect(isCredentialAdjacent({}).yes).toBe(false)
  })

  it('authRequired=true with no scheme fires (MCP OAuth-flavored fallback)', () => {
    expect(isCredentialAdjacent({ authRequired: true }).yes).toBe(true)
    expect(isCredentialAdjacent({ authRequired: true, responseHeaders: {} }).yes).toBe(true)
  })

  it('authRequired=true with non-Bearer scheme stays silent', () => {
    expect(
      isCredentialAdjacent({ authRequired: true, invalidTokenWwwAuthenticate: 'Basic realm=x' }).yes,
    ).toBe(false)
    expect(
      isCredentialAdjacent({
        authRequired: true,
        responseHeaders: { 'www-authenticate': 'Digest realm=x' },
      }).yes,
    ).toBe(false)
  })
})
