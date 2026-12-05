import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Verifies a webhook signed the Standard Webhooks way, which is what Polar
 * sends: header `webhook-signature: v1,<base64 HMAC-SHA256>` over
 * `{webhook-id}.{webhook-timestamp}.{raw body}`.
 *
 * Polar has two secret formats. Secrets created since 8 Sep 2026 follow the
 * Standard Webhooks spec (the key is the base64 part after `whsec_`); older
 * ones use the UTF-8 bytes of the whole string as the key. We accept either,
 * so the code does not depend on when the secret was created.
 *
 * Pure (no I/O), unit-tested in webhook-signature.test.ts.
 */

const TOLERANCE_SECONDS = 5 * 60

export interface WebhookHeaders {
  id: string | null
  timestamp: string | null
  signature: string | null
}

function candidateKeys(secret: string): Buffer[] {
  const keys = [Buffer.from(secret, 'utf8')]
  const raw = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) keys.unshift(Buffer.from(raw, 'base64'))
  return keys.filter((k) => k.length > 0)
}

export function verifyWebhook(body: string, headers: WebhookHeaders, secret: string, nowMs: number = Date.now()): boolean {
  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature || !secret) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > TOLERANCE_SECONDS) return false

  const signed = `${id}.${timestamp}.${body}`
  const given = signature
    .split(' ')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('v1,'))
    .map((part) => Buffer.from(part.slice(3), 'base64'))
  if (given.length === 0) return false

  for (const key of candidateKeys(secret)) {
    const expected = createHmac('sha256', key).update(signed).digest()
    for (const sig of given) {
      if (sig.length === expected.length && timingSafeEqual(sig, expected)) return true
    }
  }
  return false
}
