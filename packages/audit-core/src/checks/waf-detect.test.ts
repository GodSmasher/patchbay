import { describe, expect, it } from 'vitest'
import { detectCdnVendor, detectWafChallenge } from './waf-detect'

describe('detectCdnVendor', () => {
  it('returns undefined when no CDN headers are present', () => {
    expect(detectCdnVendor({})).toBeUndefined()
    expect(detectCdnVendor(undefined)).toBeUndefined()
    expect(detectCdnVendor({ 'content-type': 'application/json' })).toBeUndefined()
  })

  it('detects Cloudflare via cf-ray', () => {
    expect(detectCdnVendor({ 'cf-ray': '81a5-FRA' })).toBe('cloudflare')
  })

  it('detects Cloudflare via Server header', () => {
    expect(detectCdnVendor({ server: 'cloudflare' })).toBe('cloudflare')
  })

  it('detects CloudFront via x-amz-cf-id', () => {
    expect(detectCdnVendor({ 'x-amz-cf-id': 'abc123==' })).toBe('cloudfront')
  })

  it('detects Fastly via x-fastly-request-id', () => {
    expect(detectCdnVendor({ 'x-fastly-request-id': 'req-xyz' })).toBe('fastly')
  })

  it('detects Vercel via x-vercel-id', () => {
    expect(detectCdnVendor({ 'x-vercel-id': 'iad1::abc' })).toBe('vercel')
  })

  it('detects Azure Front Door via x-azure-ref', () => {
    expect(detectCdnVendor({ 'x-azure-ref': '20260101T000000Z-ab' })).toBe('azure-front-door')
  })

  it('detects Akamai via x-akamai-request-id', () => {
    expect(detectCdnVendor({ 'x-akamai-request-id': 'ak-xyz' })).toBe('akamai')
  })

  it('detects Sucuri via x-sucuri-id', () => {
    expect(detectCdnVendor({ 'x-sucuri-id': '5-abc' })).toBe('sucuri')
  })

  it('detects Netlify via x-nf-request-id', () => {
    expect(detectCdnVendor({ 'x-nf-request-id': 'nf-abc' })).toBe('netlify')
  })
})

describe('detectWafChallenge', () => {
  it('returns false with no headers', () => {
    expect(detectWafChallenge({}, 200)).toBe(false)
    expect(detectWafChallenge(undefined, 200)).toBe(false)
  })

  it('returns false for a normal CDN proxy with 200 OK', () => {
    expect(detectWafChallenge({ 'cf-ray': '81a5-FRA', 'cf-cache-status': 'MISS' }, 200)).toBe(false)
  })

  it('returns false for an origin-returned 403 without WAF signals', () => {
    // Origin's own auth 403 — not a WAF challenge.
    expect(detectWafChallenge({ 'content-type': 'application/json' }, 403)).toBe(false)
  })

  it('detects Cloudflare explicit cf-mitigated: challenge', () => {
    expect(detectWafChallenge({ 'cf-ray': '81a5-FRA', 'cf-mitigated': 'challenge' }, 403)).toBe(true)
  })

  it('detects Cloudflare cf-mitigated when value starts with challenge', () => {
    expect(detectWafChallenge({ 'cf-mitigated': 'challenge; action=jsd' }, 403)).toBe(true)
  })

  it('detects Sucuri block via x-sucuri-block', () => {
    expect(detectWafChallenge({ 'x-sucuri-block': 'RULE-001' }, 403)).toBe(true)
  })

  it('detects explicit x-waf-challenge', () => {
    expect(detectWafChallenge({ 'x-waf-challenge': 'true' }, 503)).toBe(true)
  })

  it('detects Cloudflare 403 with cf-ray but no cf-cache-status', () => {
    // Classic signature of the Cloudflare JS-challenge or firewall-rule
    // block: edge returned it, origin never saw the request.
    expect(detectWafChallenge({ 'cf-ray': '81a5-FRA' }, 403)).toBe(true)
  })

  it('detects Cloudflare 503 with cf-ray but no cf-cache-status', () => {
    expect(detectWafChallenge({ 'cf-ray': '81a5-FRA' }, 503)).toBe(true)
  })

  it('does NOT flip wafChallenge when Cloudflare passed through with cf-cache-status', () => {
    // cf-cache-status appearing means origin was reached (hit or miss or
    // revalidated). A 403 here is the origin's, not the edge's.
    expect(detectWafChallenge({ 'cf-ray': '81a5-FRA', 'cf-cache-status': 'DYNAMIC' }, 403)).toBe(false)
  })

  it('does NOT flip wafChallenge on a 200 OK even behind Cloudflare', () => {
    expect(detectWafChallenge({ 'cf-ray': '81a5-FRA' }, 200)).toBe(false)
  })
})
