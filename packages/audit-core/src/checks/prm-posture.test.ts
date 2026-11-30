import { describe, expect, it } from 'vitest'
import { prmDeclaresNoOAuth } from './prm-posture'

describe('prmDeclaresNoOAuth', () => {
  it('returns true for the Sweepless-style empty-arrays PRM', () => {
    expect(prmDeclaresNoOAuth({
      resource: 'https://sweeplessinseattle.com/mcp',
      resource_name: 'Sweepless in Seattle quote requests (MCP server)',
      scopes_supported: [],
      bearer_methods_supported: [],
    })).toBe(true)
  })

  it('returns true when authorization_servers and bearer_methods_supported are both absent', () => {
    expect(prmDeclaresNoOAuth({
      resource: 'https://example.com/mcp',
    })).toBe(true)
  })

  it('returns false when authorization_servers is populated', () => {
    expect(prmDeclaresNoOAuth({
      resource: 'https://example.com/mcp',
      authorization_servers: ['https://auth.example.com'],
      bearer_methods_supported: [],
    })).toBe(false)
  })

  it('returns false when bearer_methods_supported is populated', () => {
    expect(prmDeclaresNoOAuth({
      resource: 'https://example.com/mcp',
      bearer_methods_supported: ['header'],
    })).toBe(false)
  })

  it('returns false for null / undefined / non-object input', () => {
    expect(prmDeclaresNoOAuth(null)).toBe(false)
    expect(prmDeclaresNoOAuth(undefined)).toBe(false)
    expect(prmDeclaresNoOAuth('{"foo":"bar"}')).toBe(false)
    expect(prmDeclaresNoOAuth(42)).toBe(false)
  })

  it('treats authorization_servers as empty when the value is not an array', () => {
    expect(prmDeclaresNoOAuth({
      authorization_servers: 'https://auth.example.com',
      bearer_methods_supported: [],
    })).toBe(true)
  })
})
