import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

/**
 * Validates a customer-supplied MCP endpoint before we store or scan it.
 * Scheduled scans run from our servers, possibly with the customer's token,
 * so the target must be a public https host — never our own network.
 *
 * PATCHBAY_ALLOW_PRIVATE_TARGETS=1 lifts this outside production so the
 * bundled demo server (http://localhost:3400/demo/mcp) can be scanned in dev.
 */

function devOverride(): boolean {
  return process.env.NODE_ENV !== 'production' && process.env.PATCHBAY_ALLOW_PRIVATE_TARGETS === '1'
}

function isPrivateAddress(ip: string): boolean {
  if (ip.includes(':')) {
    const v6 = ip.toLowerCase()
    if (v6.startsWith('::ffff:')) return isPrivateAddress(v6.slice(7))
    return v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe80')
  }
  const [a = 0, b = 0] = ip.split('.').map(Number)
  return (
    a === 0 || a === 10 || a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  )
}

export type TargetCheck = { ok: true; url: string } | { ok: false; error: string }

export async function checkTarget(raw: string): Promise<TargetCheck> {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return { ok: false, error: 'that is not a valid URL' }
  }
  if (raw.length > 300) return { ok: false, error: 'URL is too long' }
  if (u.username || u.password) return { ok: false, error: 'put credentials in the token field, not in the URL' }
  u.hash = ''
  const url = u.toString()

  if (devOverride()) return { ok: true, url }

  if (u.protocol !== 'https:') return { ok: false, error: 'the endpoint must use https://' }
  const host = u.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
    return { ok: false, error: 'the endpoint must be reachable from the internet' }
  }
  try {
    const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true })
    if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) {
      return { ok: false, error: 'the endpoint must be reachable from the internet' }
    }
  } catch {
    return { ok: false, error: `could not resolve ${host}` }
  }
  return { ok: true, url }
}
