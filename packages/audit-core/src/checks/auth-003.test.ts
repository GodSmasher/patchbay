import { describe, expect, it } from 'vitest'
import { auth003 } from './auth-003'
import { remoteSnap } from './test-helpers'

describe('AUTH-003', () => {
  it('fires when S256 is missing', () => {
    const r = auth003.run(remoteSnap({ oauthAuthServer: { code_challenge_methods_supported: ['plain'] } }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('high')
  })

  it('fires when metadata lacks code_challenge_methods', () => {
    const r = auth003.run(remoteSnap({ oauthAuthServer: { issuer: 'https://x' } }))
    expect(r).toHaveLength(1)
  })

  it('passes when S256 is listed', () => {
    const r = auth003.run(remoteSnap({ oauthAuthServer: { code_challenge_methods_supported: ['S256'] } }))
    expect(r).toEqual([])
  })

  it('does not fire without OAuth metadata', () => {
    expect(auth003.run(remoteSnap({}))).toEqual([])
  })

  it('does not fire when PRM declares no-OAuth posture (Sweepless pattern)', () => {
    // AS metadata exists (for anonymous registration / documentation) but
    // PRM declares no authorization_servers and no bearer methods → RFC
    // 9728 signal that no OAuth flow applies. PKCE check is moot.
    expect(auth003.run(remoteSnap({
      oauthAuthServer: { issuer: 'https://x' },
      oauthProtectedResource: { resource: 'https://x/mcp', scopes_supported: [], bearer_methods_supported: [] },
    }))).toEqual([])
  })

  it('still fires when PRM has authorization_servers (OAuth actually in use)', () => {
    expect(auth003.run(remoteSnap({
      oauthAuthServer: { issuer: 'https://x' },
      oauthProtectedResource: { authorization_servers: ['https://auth.example.com'], bearer_methods_supported: [] },
    }))).toHaveLength(1)
  })
})
