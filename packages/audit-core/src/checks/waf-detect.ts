/**
 * CDN + WAF detection from response headers. Two distinct signals:
 *
 *   `cdnVendor`:   a CDN sits in front of the origin. Normal operating
 *                  posture for most production MCP deployments; not itself a
 *                  reason to skip any check. Surfaced as metadata only.
 *
 *   `wafChallenge`: the response we captured came from the CDN's WAF, not
 *                   from the origin. The body is a challenge page; response
 *                   headers reflect the challenge, not the server. HEADERS-001
 *                   sub-findings that read header values become misleading
 *                   under this signal (they'd be judging the challenge page,
 *                   not the real server). AUTH-007's "wrong status for invalid
 *                   bearer" finding becomes misleading when wafChallenge is
 *                   true and the status is 403 — the 403 came from WAF
 *                   turning the probe away before the server saw it.
 *
 * Added 2026-12-03 per the methodology risk matrix: HEADERS-001 + AUTH-007
 * shared the "CDN at edge" FP vector flagged in the matrix as single biggest
 * FP source. Scope is intentionally narrow — any-CDN presence does not
 * disable checks, only explicit challenge signals do.
 */

export type CdnVendor =
  | 'cloudflare'
  | 'cloudfront'
  | 'fastly'
  | 'vercel'
  | 'azure-front-door'
  | 'akamai'
  | 'sucuri'
  | 'bunny'
  | 'netlify'

/**
 * Vendor detection by response-header signatures. Keys are the lowercase
 * header name; a match populates `cdnVendor`. Ordering matters only when
 * multiple vendors' signatures appear simultaneously (rare); the first one
 * wins, so the more specific signatures come first.
 */
const VENDOR_SIGNATURES: Array<{ vendor: CdnVendor; match: (headers: Record<string, string>) => boolean }> = [
  { vendor: 'cloudflare', match: (h) => 'cf-ray' in h || /cloudflare/i.test(h['server'] ?? '') },
  { vendor: 'cloudfront', match: (h) => 'x-amz-cf-id' in h || 'x-amz-cf-pop' in h },
  { vendor: 'fastly', match: (h) => 'x-fastly-request-id' in h || 'x-served-by' in h && /cache-/.test(h['x-served-by'] ?? '') },
  { vendor: 'vercel', match: (h) => 'x-vercel-id' in h || /vercel/i.test(h['server'] ?? '') },
  { vendor: 'azure-front-door', match: (h) => 'x-azure-ref' in h || 'x-fd-healthprobe' in h },
  { vendor: 'akamai', match: (h) => 'x-akamai-request-id' in h || /akamai/i.test(h['server'] ?? '') },
  { vendor: 'sucuri', match: (h) => 'x-sucuri-id' in h || 'x-sucuri-cache' in h },
  { vendor: 'bunny', match: (h) => 'cdn-cache' in h && /bunny/i.test(h['server'] ?? '') },
  { vendor: 'netlify', match: (h) => 'x-nf-request-id' in h },
]

export function detectCdnVendor(headers: Record<string, string> | undefined): CdnVendor | undefined {
  if (!headers) return undefined
  for (const { vendor, match } of VENDOR_SIGNATURES) {
    if (match(headers)) return vendor
  }
  return undefined
}

/**
 * True when the captured response is a WAF challenge rather than the server's
 * own response. Three signal shapes:
 *
 *   - Cloudflare `cf-mitigated: challenge` (explicit WAF intervention)
 *   - A known CDN vendor + HTTP 403 + no server-identifying headers
 *     (`server-timing`, the server's own `x-*` headers): the 403 came from
 *     the edge, not the origin
 *   - Sucuri's WAF header shape (`x-sucuri-block: ...`)
 *
 * False-negative over false-positive by design: a server that returns 403
 * via its own auth layer looks the same from outside as a WAF 403 and
 * cannot be told apart without the response body. We only flip
 * `wafChallenge` when we have explicit WAF header signal. HEADERS-001 and
 * AUTH-007 use this flag to suppress misleading findings; they stay silent
 * on this FP path, not loud with wrong severity.
 */
export function detectWafChallenge(
  headers: Record<string, string> | undefined,
  httpStatus: number | undefined,
): boolean {
  if (!headers) return false
  const cfMitigated = (headers['cf-mitigated'] ?? '').toLowerCase()
  if (cfMitigated === 'challenge' || cfMitigated.startsWith('challenge')) return true
  if (headers['x-sucuri-block']) return true
  if (headers['x-waf-challenge']) return true
  // Cloudflare's JS challenge pages expose cf-ray but no cf-cache-status
  // and status 403/503. Rare outside WAF-active deployments.
  if ((httpStatus === 403 || httpStatus === 503) && headers['cf-ray'] && !headers['cf-cache-status']) {
    return true
  }
  return false
}
