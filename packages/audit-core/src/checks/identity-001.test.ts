import { describe, expect, it } from 'vitest'
import { identity001 } from './identity-001'
import { remoteSnap } from './test-helpers'

const TOKEN_EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'

describe('IDENTITY-001', () => {
  it('fires medium when grant_types_supported is absent AND multi-tenancy signals present (DCR)', () => {
    const findings = identity001.run(remoteSnap({
      oauthAuthServer: {
        issuer: 'https://x',
        registration_endpoint: 'https://x/register',
      },
    }))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('medium')
  })

  it('fires medium when grant_types_supported omits token-exchange AND multi-tenancy signals present', () => {
    const findings = identity001.run(remoteSnap({
      oauthAuthServer: {
        issuer: 'https://x',
        grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
        scopes_supported: ['workspace:read', 'workspace:write'],
      },
    }))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('medium')
    const ev = findings[0]?.evidence ?? ''
    expect(ev).toContain('authorization_code, refresh_token, client_credentials')
    expect(ev).toMatch(/tenancy-shaped scope/)
  })

  it('passes when grant_types_supported includes token-exchange (even without tenancy signals)', () => {
    expect(identity001.run(remoteSnap({
      oauthAuthServer: {
        issuer: 'https://x',
        grant_types_supported: ['authorization_code', TOKEN_EXCHANGE],
      },
    }))).toEqual([])
  })

  it('does not fire without any OAuth metadata (server is not OAuth-protected at all)', () => {
    expect(identity001.run(remoteSnap({}))).toEqual([])
  })

  it('does not fire when the remote probe did not reach the server', () => {
    const snap = remoteSnap({ reachable: false, oauthAuthServer: undefined })
    expect(identity001.run(snap)).toEqual([])
  })

  describe('multi-tenancy heuristic (2026-12-03 audit)', () => {
    it('downgrades to info/low for single-tenant servers (no tenancy signals)', () => {
      const findings = identity001.run(remoteSnap({
        oauthAuthServer: {
          issuer: 'https://x',
          grant_types_supported: ['authorization_code'],
          scopes_supported: ['read', 'write'],
          // no registration_endpoint, no tenant-shaped scopes
        },
        tools: [{ name: 'get_file' }, { name: 'list_files' }],
      }))
      expect(findings).toHaveLength(1)
      expect(findings[0]?.severity).toBe('info')
      expect(findings[0]?.confidence).toBe('low')
      expect(findings[0]?.title).toMatch(/single-tenant/i)
    })

    it('fires medium when AS exposes DCR (registration_endpoint)', () => {
      const findings = identity001.run(remoteSnap({
        oauthAuthServer: {
          issuer: 'https://x',
          registration_endpoint: 'https://x/register',
          grant_types_supported: ['authorization_code'],
        },
      }))
      expect(findings[0]?.severity).toBe('medium')
      expect(findings[0]?.evidence).toMatch(/Dynamic Client Registration/)
    })

    it('fires medium when tool names imply multi-tenancy', () => {
      const findings = identity001.run(remoteSnap({
        oauthAuthServer: { issuer: 'https://x', grant_types_supported: ['authorization_code'] },
        tools: [{ name: 'list_organizations' }, { name: 'get_file' }],
      }))
      expect(findings[0]?.severity).toBe('medium')
      expect(findings[0]?.evidence).toMatch(/multi-tenancy/)
    })

    it('fires medium when PRM resource identifier contains a tenancy-shaped token', () => {
      const findings = identity001.run(remoteSnap({
        oauthAuthServer: { issuer: 'https://x' },
        oauthProtectedResource: { resource: 'https://x/mcp/tenants/{tenantId}' },
      }))
      expect(findings[0]?.severity).toBe('medium')
    })
  })
})
