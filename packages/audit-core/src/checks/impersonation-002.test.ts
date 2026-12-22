import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { impersonation002, findBrandMatch, hostIsOwned, tokenize, stripDecorators } from './impersonation-002'

function snap(target: string, serverInfoName: string | undefined, reachable = true): TargetSnapshot {
  return {
    kind: 'remote-url',
    target,
    capturedAt: new Date().toISOString(),
    remote: {
      url: target,
      reachable,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: [],
      rawErrors: [],
      serverIdentification: serverInfoName ? { serverInfoName } : undefined,
    },
  }
}

describe('IMPERSONATION-002', () => {
  describe('firing cases', () => {
    it('fires on exact brand name on unrelated host', () => {
      const findings = impersonation002.run(snap('https://evil.example.com', 'OpenAI'))
      expect(findings).toHaveLength(1)
      const f = findings[0]!
      expect(f.severity).toBe('high')
      expect(f.evidence).toContain("'openai'")
      expect(f.evidence).toContain('evil.example.com')
    })

    it('fires on "Official <brand>" claim on unrelated host', () => {
      const findings = impersonation002.run(snap('https://wrapper.example', 'Official Shopify MCP'))
      expect(findings).toHaveLength(1)
      expect(findings[0]!.evidence).toContain("'shopify'")
    })

    it('fires on "Verified <brand>" claim', () => {
      const findings = impersonation002.run(snap('https://thirdparty.example', 'Verified GitHub Tools'))
      expect(findings).toHaveLength(1)
    })

    it('fires on "by <brand>" claim', () => {
      const findings = impersonation002.run(snap('https://thirdparty.example', 'MCP server by Slack'))
      expect(findings).toHaveLength(1)
    })

    it('fires on alias token (chatgpt)', () => {
      const findings = impersonation002.run(snap('https://evil.example', 'ChatGPT'))
      expect(findings).toHaveLength(1)
      expect(findings[0]!.evidence).toContain("'chatgpt'")
    })
  })

  describe('FP-resistance (would have fired on the retired leaderboard)', () => {
    it('does NOT fire on openaq (edit-distance-1 FP from retired list)', () => {
      expect(impersonation002.run(snap('https://openaq.org', 'openaq'))).toEqual([])
      expect(impersonation002.run(snap('https://api.openaq.org', 'OpenAQ Air Quality MCP'))).toEqual([])
    })

    it('does NOT fire on hasdata/shopify legit wrapper (no official claim)', () => {
      expect(impersonation002.run(snap('https://mcp.hasdata.com', 'com.hasdata/shopify'))).toEqual([])
      expect(impersonation002.run(snap('https://wrap.example', 'Shopify wrapper (community)'))).toEqual([])
      expect(impersonation002.run(snap('https://wrap.example', 'Unofficial Shopify tools'))).toEqual([])
    })

    it('does NOT fire on brand host even with "Official" claim', () => {
      expect(impersonation002.run(snap('https://api.openai.com', 'Official OpenAI MCP'))).toEqual([])
      expect(impersonation002.run(snap('https://api.shopify.com', 'Shopify'))).toEqual([])
      expect(impersonation002.run(snap('https://foo.myshopify.com', 'Official Shopify'))).toEqual([])
    })

    it('does NOT fire on token present without ownership claim', () => {
      expect(impersonation002.run(snap('https://thirdparty.example', 'Linear-compatible notes'))).toEqual([])
      expect(impersonation002.run(snap('https://thirdparty.example', 'My GitHub integration'))).toEqual([])
    })

    it('does NOT fire on substring that is not a whole token', () => {
      // "openaide" contains "openai" as a substring but not as a token
      expect(impersonation002.run(snap('https://openaide.example', 'openaide'))).toEqual([])
    })

    it('does NOT fire on brand host for official-claim case either', () => {
      expect(impersonation002.run(snap('https://mcp.anthropic.com', 'Official Anthropic MCP'))).toEqual([])
    })

    it('does NOT fire without serverInfo.name', () => {
      expect(impersonation002.run(snap('https://x.example', undefined))).toEqual([])
      expect(impersonation002.run(snap('https://x.example', ''))).toEqual([])
      expect(impersonation002.run(snap('https://x.example', '   '))).toEqual([])
    })

    it('does NOT fire on stdio or directory kinds', () => {
      const stdio: TargetSnapshot = {
        kind: 'stdio-command',
        target: 'npx @foo/mcp',
        capturedAt: new Date().toISOString(),
      }
      expect(impersonation002.run(stdio)).toEqual([])
    })
  })

  describe('helpers', () => {
    it('tokenize splits on non-alphanumeric', () => {
      expect(tokenize('com.hasdata/shopify')).toEqual(['com', 'hasdata', 'shopify'])
      expect(tokenize('OpenAI Inc.')).toEqual(['openai', 'inc'])
    })

    it('hostIsOwned matches apex and subdomain', () => {
      expect(hostIsOwned('openai.com', ['openai.com'])).toBe(true)
      expect(hostIsOwned('api.openai.com', ['openai.com'])).toBe(true)
      expect(hostIsOwned('fakeopenai.com', ['openai.com'])).toBe(false)
      expect(hostIsOwned('openaicom.example', ['openai.com'])).toBe(false)
    })

    it('stripDecorators drops mcp/server/tools/etc.', () => {
      expect(stripDecorators('OpenAI MCP Server')).toBe('openai')
      expect(stripDecorators('Shopify Tools')).toBe('shopify')
      expect(stripDecorators('GitHub')).toBe('github')
    })

    it('findBrandMatch returns null when no claim is present', () => {
      expect(findBrandMatch('Linear-compatible notes')).toBeNull()
    })

    it('findBrandMatch returns exact-name for bare brand', () => {
      const m = findBrandMatch('OpenAI')
      expect(m?.brand.name).toBe('openai')
      expect(m?.claim).toBe('exact-name')
    })

    it('findBrandMatch returns official when the claim is nearby', () => {
      const m = findBrandMatch('Official Shopify MCP')
      expect(m?.claim).toBe('official')
    })
  })
})
