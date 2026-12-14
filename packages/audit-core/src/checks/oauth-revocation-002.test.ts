import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { oauthRevocation002, analyseAs, hostOf, sameRegistrableHost } from './oauth-revocation-002'

function snap(as: Record<string, unknown> | undefined, reachable = true): TargetSnapshot {
  return {
    kind: 'remote-url',
    target: 'https://api.example',
    capturedAt: new Date().toISOString(),
    remote: {
      url: 'https://api.example',
      reachable,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: [],
      rawErrors: [],
      oauthAuthServer: as,
    },
  }
}

describe('OAUTH-REVOCATION-002', () => {
  it('does not fire when unreachable', () => {
    expect(oauthRevocation002.run(snap({ revocation_endpoint: 'http://as.example/revoke' }, false))).toEqual([])
  })

  it('does not fire when no AS metadata', () => {
    expect(oauthRevocation002.run(snap(undefined))).toEqual([])
    expect(oauthRevocation002.run(snap({}))).toEqual([])
  })

  it('does not fire when no revocation_endpoint in AS metadata (OR-001 territory)', () => {
    expect(oauthRevocation002.run(snap({ issuer: 'https://as.example' }))).toEqual([])
  })

  describe('(A) HTTP revocation endpoint', () => {
    it('fires HIGH on http:// revocation_endpoint', () => {
      const f = oauthRevocation002.run(snap({
        issuer: 'https://as.example',
        revocation_endpoint: 'http://as.example/revoke',
      }))
      expect(f).toHaveLength(1)
      expect(f[0]!.severity).toBe('high')
      expect(f[0]!.evidence).toContain('plaintext HTTP')
    })

    it('does NOT fire on https://', () => {
      expect(oauthRevocation002.run(snap({
        issuer: 'https://as.example',
        revocation_endpoint: 'https://as.example/revoke',
      }))).toEqual([])
    })
  })

  describe('(B) cross-host endpoint with no auth methods', () => {
    it('fires MEDIUM when revocation host differs from issuer host AND no auth methods declared', () => {
      const f = oauthRevocation002.run(snap({
        issuer: 'https://as.example.com',
        revocation_endpoint: 'https://other.example/revoke',
      }))
      expect(f).toHaveLength(1)
      expect(f[0]!.severity).toBe('medium')
      expect(f[0]!.evidence).toContain('cross')
    })

    it('does NOT fire for same registrable host (api.example.com vs as.example.com)', () => {
      expect(oauthRevocation002.run(snap({
        issuer: 'https://api.example.com',
        revocation_endpoint: 'https://as.example.com/revoke',
      }))).toEqual([])
    })

    it('does NOT fire when cross-host but auth methods declared', () => {
      expect(oauthRevocation002.run(snap({
        issuer: 'https://as.example.com',
        revocation_endpoint: 'https://other.example/revoke',
        revocation_endpoint_auth_methods_supported: ['client_secret_basic'],
      }))).toEqual([])
    })
  })

  describe('(C) unauthenticated revocation on a confidential-client server', () => {
    it("fires on auth_methods = ['none'] with client_credentials grant", () => {
      const f = oauthRevocation002.run(snap({
        issuer: 'https://as.example',
        revocation_endpoint: 'https://as.example/revoke',
        revocation_endpoint_auth_methods_supported: ['none'],
        grant_types_supported: ['client_credentials', 'refresh_token'],
      }))
      expect(f).toHaveLength(1)
      expect(f[0]!.evidence).toContain('unauthenticated')
    })

    it("does NOT fire when 'none' is listed alongside a real method", () => {
      expect(oauthRevocation002.run(snap({
        issuer: 'https://as.example',
        revocation_endpoint: 'https://as.example/revoke',
        revocation_endpoint_auth_methods_supported: ['none', 'client_secret_basic'],
        grant_types_supported: ['client_credentials'],
      }))).toEqual([])
    })

    it("does NOT fire when 'none' is the only method but grants are public-only", () => {
      expect(oauthRevocation002.run(snap({
        issuer: 'https://as.example',
        revocation_endpoint: 'https://as.example/revoke',
        revocation_endpoint_auth_methods_supported: ['none'],
        grant_types_supported: ['urn:ietf:params:oauth:grant-type:device_code'],
      }))).toEqual([])
    })
  })

  describe('composite', () => {
    it('reports one finding covering multiple flaws, severity is the max', () => {
      const f = oauthRevocation002.run(snap({
        issuer: 'https://as.example',
        revocation_endpoint: 'http://other.example/revoke',
        grant_types_supported: ['client_credentials'],
        revocation_endpoint_auth_methods_supported: ['none'],
      }))
      expect(f).toHaveLength(1)
      expect(f[0]!.severity).toBe('high')
      expect(f[0]!.evidence).toContain('plaintext HTTP')
      expect(f[0]!.evidence).toContain('unauthenticated')
    })
  })

  describe('helpers', () => {
    it('hostOf returns null on invalid URL', () => {
      expect(hostOf('not-a-url')).toBeNull()
      expect(hostOf('https://foo.example/bar')).toBe('foo.example')
    })

    it('sameRegistrableHost handles exact, subdomain and unrelated', () => {
      expect(sameRegistrableHost('a.example.com', 'b.example.com')).toBe(true)
      expect(sameRegistrableHost('example.com', 'other.com')).toBe(false)
    })

    it('analyseAs returns [] for no revocation_endpoint', () => {
      expect(analyseAs({ issuer: 'https://x' })).toEqual([])
    })
  })
})
