import { describe, expect, it } from 'vitest'
import { secret002 } from './secret-002'
import { dirSnap } from './test-helpers'

describe('SECRET-002', () => {
  it('fires when secret env is used and no refresh path exists', () => {
    // MY_API_KEY does not match any upstream-service prefix → treated as
    // server-own credential. Historical SECRET-002 behaviour.
    const r = secret002.run(dirSnap({ secretEnvVarsUsed: ['MY_API_KEY'], hasRefreshTokenPath: false }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('medium')
  })

  it('passes when a refresh path exists', () => {
    const r = secret002.run(dirSnap({ secretEnvVarsUsed: ['MY_API_KEY'], hasRefreshTokenPath: true }))
    expect(r).toEqual([])
  })

  it('does not fire with no secret env vars', () => {
    expect(secret002.run(dirSnap({ secretEnvVarsUsed: [] }))).toEqual([])
  })

  describe('upstream-service downgrade (audit 2026-12-01)', () => {
    it('downgrades to info when every env var matches a known upstream prefix', () => {
      // GitHub + OpenAI + Stripe — all upstream services the MCP server
      // calls. SECRET-002 is meant to flag server-own client auth, not
      // upstream API calls that don't have refresh tokens by design.
      const r = secret002.run(dirSnap({
        secretEnvVarsUsed: ['GITHUB_TOKEN', 'OPENAI_API_KEY', 'STRIPE_SECRET_KEY'],
        hasRefreshTokenPath: false,
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.confidence).toBe('low')
      expect(r[0]!.title).toMatch(/upstream-service/i)
      expect(r[0]!.evidence).toContain('GITHUB_TOKEN')
    })

    it('surfaces server-own names explicitly in mixed-set evidence', () => {
      const r = secret002.run(dirSnap({
        secretEnvVarsUsed: ['CUSTOMER_PORTAL_API_KEY', 'STRIPE_SECRET_KEY', 'GITHUB_TOKEN'],
        hasRefreshTokenPath: false,
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('medium')
      expect(r[0]!.evidence).toContain('CUSTOMER_PORTAL_API_KEY')
      // Upstream names appear only in the trailing completeness note.
      expect(r[0]!.evidence).toMatch(/Upstream-service env vars also detected.*STRIPE_SECRET_KEY/)
    })

    it('does not downgrade when the only env var is a non-upstream name', () => {
      const r = secret002.run(dirSnap({
        secretEnvVarsUsed: ['CUSTOMER_PORTAL_API_KEY'],
        hasRefreshTokenPath: false,
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('medium')
    })

    it('handles a database-only credential set (common MCP pattern) as upstream', () => {
      // MCP server that only wraps a database. Env has DATABASE_URL or
      // POSTGRES_PASSWORD. These are upstream-service credentials;
      // SECRET-002 should not fire medium.
      const r = secret002.run(dirSnap({
        secretEnvVarsUsed: ['DATABASE_URL', 'POSTGRES_PASSWORD'],
        hasRefreshTokenPath: false,
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
    })

    it('handles AWS-only credentials as upstream', () => {
      const r = secret002.run(dirSnap({
        secretEnvVarsUsed: ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'],
        hasRefreshTokenPath: false,
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
    })
  })
})
