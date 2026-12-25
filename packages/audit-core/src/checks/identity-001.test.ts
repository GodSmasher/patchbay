import { describe, expect, it } from 'vitest'
import { identity001 } from './identity-001'
import { remoteSnap } from './test-helpers'

const TOKEN_EXCHANGE = 'urn:ietf:params:oauth:grant-type:token-exchange'

describe('IDENTITY-001', () => {
  it('fires info when metadata is present and token exchange is absent', () => {
    const findings = identity001.run(remoteSnap({
      oauthAuthServer: {
        issuer: 'https://x',
        grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'],
      },
    }))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('info')
    expect(findings[0]?.confidence).toBe('low')
    const ev = findings[0]?.evidence ?? ''
    expect(ev).toContain('authorization_code, refresh_token, client_credentials')
    expect(ev).toContain(TOKEN_EXCHANGE)
  })

  it('fires info when grant_types_supported is absent entirely', () => {
    const findings = identity001.run(remoteSnap({ oauthAuthServer: { issuer: 'https://x' } }))
    expect(findings).toHaveLength(1)
    expect(findings[0]?.severity).toBe('info')
    expect(findings[0]?.confidence).toBe('low')
    const ev = findings[0]?.evidence ?? ''
    expect(ev).toContain('served without grant_types_supported')
    expect(ev).toContain('RFC 8414')
  })

  it('says only what the metadata shows in title, evidence and fix', () => {
    const findings = identity001.run(remoteSnap({
      oauthAuthServer: { issuer: 'https://x', grant_types_supported: ['authorization_code'] },
    }))
    expect(findings).toHaveLength(1)
    const f = findings[0]!
    expect(f.title).toMatch(/metadata does not list RFC 8693 token exchange/i)
    expect(f.evidence).toContain('metadata observation only')
    expect(f.evidence).toMatch(/did not call the token endpoint/)
    expect(f.fix).toMatch(/No change is required|no change is required/)
    expect(f.title).not.toMatch(/agent-identity|propagation|multi-tenant|audit trail/i)
    expect(f.evidence).not.toMatch(/multi-tenant|audit trail|only the agent|every tools\/call/i)
    expect(f.fix).not.toMatch(/implement RFC 8693|must/i)
  })

  it('passes when grant_types_supported includes token-exchange', () => {
    expect(identity001.run(remoteSnap({
      oauthAuthServer: {
        issuer: 'https://x',
        grant_types_supported: ['authorization_code', TOKEN_EXCHANGE],
      },
    }))).toEqual([])
  })

  it('does not fire when no authorization-server metadata is present', () => {
    expect(identity001.run(remoteSnap({}))).toEqual([])
  })

  it('does not fire when the remote probe did not reach the server', () => {
    const snap = remoteSnap({ reachable: false, oauthAuthServer: undefined })
    expect(identity001.run(snap)).toEqual([])
  })
})
