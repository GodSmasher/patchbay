import { describe, expect, it } from 'vitest'
import { resource001 } from './resource-001'
import { remoteSnap } from './test-helpers'

const AS = ['https://auth.example.com']
const VALID_PRM = {
  resource: 'https://x.example',
  authorization_servers: AS,
}

function ids(findings: ReturnType<typeof resource001.run>) {
  return findings.map((f) => f.id).sort()
}

describe('RESOURCE-001 depth-upgrade', () => {
  describe('scope gate', () => {
    it('does not fire on servers that do not use OAuth', () => {
      expect(resource001.run(remoteSnap({ authRequired: false }))).toEqual([])
    })

    it('does not fire without any remote probe', () => {
      expect(resource001.run({ kind: 'remote-url', target: 'https://x', capturedAt: '' })).toEqual([])
    })
  })

  describe('.1 no PRM document', () => {
    it('fires high when server uses OAuth but has no PRM document', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthAuthServer: { issuer: 'https://x' },
      }))
      expect(f).toHaveLength(1)
      expect(f[0]?.id).toBe('RESOURCE-001.1')
      expect(f[0]?.severity).toBe('high')
      expect(f[0]?.title).toMatch(/No \/\.well-known\/oauth-protected-resource/)
    })

    it('short-circuits: no other sub-findings when PRM missing', () => {
      const f = resource001.run(remoteSnap({ authRequired: true }))
      expect(ids(f)).toEqual(['RESOURCE-001.1'])
    })
  })

  describe('.2 authorization_servers missing / invalid', () => {
    it.each([
      ['field missing entirely', { resource: 'https://x.example' }],
      ['empty array', { authorization_servers: [] }],
      ['non-string elements', { authorization_servers: [123, null] }],
      ['empty string entry', { authorization_servers: [''] }],
    ])('fires high (%s)', (_label, prm) => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: prm as Record<string, unknown>,
      }))
      expect(ids(f)).toContain('RESOURCE-001.2')
      expect(f.find((x) => x.id === 'RESOURCE-001.2')?.severity).toBe('high')
    })
  })

  describe('.3 non-HTTPS / malformed authorization_servers URL', () => {
    it.each([
      ['http URL', ['http://auth.example.com']],
      ['bare host', ['auth.example.com']],
      ['mixed valid + invalid', ['https://auth.example.com', 'ftp://evil.example']],
    ])('fires medium (%s)', (_label, servers) => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { resource: 'https://x.example', authorization_servers: servers },
      }))
      expect(ids(f)).toContain('RESOURCE-001.3')
      expect(f.find((x) => x.id === 'RESOURCE-001.3')?.severity).toBe('medium')
    })

    it('does not fire when every entry is an absolute HTTPS URL', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, authorization_servers: ['https://a', 'https://b'] },
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.3')
    })
  })

  describe('.4 resource field missing', () => {
    it.each([
      ['field absent', { authorization_servers: AS }],
      ['empty string', { resource: '', authorization_servers: AS }],
      ['non-string number', { resource: 42, authorization_servers: AS }],
    ])('fires medium (%s)', (_label, prm) => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: prm as Record<string, unknown>,
      }))
      expect(ids(f)).toContain('RESOURCE-001.4')
      expect(f.find((x) => x.id === 'RESOURCE-001.4')?.severity).toBe('medium')
    })
  })

  describe('.5 resource doesn\'t match endpoint', () => {
    it('fires medium when host differs', () => {
      const f = resource001.run(remoteSnap({
        url: 'https://alice.example/mcp',
        authRequired: true,
        oauthProtectedResource: { resource: 'https://bob.example/mcp', authorization_servers: AS },
      }))
      expect(ids(f)).toContain('RESOURCE-001.5')
    })

    it('fires medium when path differs', () => {
      const f = resource001.run(remoteSnap({
        url: 'https://alice.example/mcp',
        authRequired: true,
        oauthProtectedResource: { resource: 'https://alice.example/other', authorization_servers: AS },
      }))
      expect(ids(f)).toContain('RESOURCE-001.5')
    })

    it('does not fire on trailing-slash difference', () => {
      const f = resource001.run(remoteSnap({
        url: 'https://alice.example/mcp',
        authRequired: true,
        oauthProtectedResource: { resource: 'https://alice.example/mcp/', authorization_servers: AS },
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.5')
    })

    it('does not fire on hostname case difference', () => {
      const f = resource001.run(remoteSnap({
        url: 'https://Alice.Example/mcp',
        authRequired: true,
        oauthProtectedResource: { resource: 'https://alice.example/mcp', authorization_servers: AS },
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.5')
    })
  })

  describe('.6 bearer_methods_supported includes query', () => {
    it('fires medium when "query" present', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, bearer_methods_supported: ['header', 'query'] },
      }))
      expect(ids(f)).toContain('RESOURCE-001.6')
    })

    it('matches case-insensitively', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, bearer_methods_supported: ['QUERY'] },
      }))
      expect(ids(f)).toContain('RESOURCE-001.6')
    })

    it('does not fire when only "header" / "body"', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, bearer_methods_supported: ['header', 'body'] },
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.6')
    })
  })

  describe('.7 bearer_methods_supported has unknown method', () => {
    it('fires low for an undefined method', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, bearer_methods_supported: ['header', 'cookie'] },
      }))
      const f7 = f.find((x) => x.id === 'RESOURCE-001.7')
      expect(f7).toBeDefined()
      expect(f7?.severity).toBe('low')
    })

    it('does not fire when every method is RFC-6750', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, bearer_methods_supported: ['header', 'body', 'query'] },
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.7')
    })
  })

  describe('.8 scopes_supported malformed', () => {
    it.each([
      ['not an array', 'read write'],
      ['array with non-string', ['read', 42]],
      ['array with empty string', ['read', '']],
    ])('fires low (%s)', (_label, scopes) => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, scopes_supported: scopes },
      }))
      const f8 = f.find((x) => x.id === 'RESOURCE-001.8')
      expect(f8).toBeDefined()
      expect(f8?.severity).toBe('low')
    })

    it('does not fire when absent', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: VALID_PRM,
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.8')
    })

    it('does not fire when a well-formed non-empty array', () => {
      const f = resource001.run(remoteSnap({
        authRequired: true,
        oauthProtectedResource: { ...VALID_PRM, scopes_supported: ['read', 'write'] },
      }))
      expect(ids(f)).not.toContain('RESOURCE-001.8')
    })
  })

  describe('clean baseline', () => {
    it('emits zero findings for a well-formed PRM', () => {
      expect(resource001.run(remoteSnap({
        authRequired: true,
        oauthAuthServer: { issuer: 'https://auth.example.com' },
        oauthProtectedResource: VALID_PRM,
      }))).toEqual([])
    })
  })
})
