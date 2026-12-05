import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { verifyWebhook } from './webhook-signature'

const NOW = 1_800_000_000_000
const ts = String(NOW / 1000)
const body = '{"type":"subscription.active","data":{"id":"sub_1"}}'

function sign(key: Buffer, id = 'evt_1', timestamp = ts, payload = body): string {
  return 'v1,' + createHmac('sha256', key).update(`${id}.${timestamp}.${payload}`).digest('base64')
}

describe('verifyWebhook', () => {
  const raw = Buffer.from('0123456789abcdef0123456789abcdef')
  const standardSecret = 'whsec_' + raw.toString('base64')

  it('accepts a Standard Webhooks signature (key = base64 part of the secret)', () => {
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: ts, signature: sign(raw) }, standardSecret, NOW)).toBe(true)
  })

  it('accepts the older format (key = the whole secret as text)', () => {
    const legacy = 'whsec_ovyN6cPrTv56AApvzCaJno08SSmGJmgbWilb33N2JuK'
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: ts, signature: sign(Buffer.from(legacy, 'utf8')) }, legacy, NOW)).toBe(true)
  })

  it('accepts when one of several signatures matches', () => {
    const signature = `v1,${Buffer.from('nope').toString('base64')} ${sign(raw)}`
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: ts, signature }, standardSecret, NOW)).toBe(true)
  })

  it('rejects a changed body, id or secret', () => {
    const signature = sign(raw)
    expect(verifyWebhook(body + ' ', { id: 'evt_1', timestamp: ts, signature }, standardSecret, NOW)).toBe(false)
    expect(verifyWebhook(body, { id: 'evt_2', timestamp: ts, signature }, standardSecret, NOW)).toBe(false)
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: ts, signature }, 'whsec_' + Buffer.from('another-key-another-key').toString('base64'), NOW)).toBe(false)
  })

  it('rejects an old timestamp even with a valid signature', () => {
    const old = String(NOW / 1000 - 6 * 60)
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: old, signature: sign(raw, 'evt_1', old) }, standardSecret, NOW)).toBe(false)
  })

  it('rejects missing headers and an empty secret', () => {
    expect(verifyWebhook(body, { id: null, timestamp: ts, signature: sign(raw) }, standardSecret, NOW)).toBe(false)
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: ts, signature: null }, standardSecret, NOW)).toBe(false)
    expect(verifyWebhook(body, { id: 'evt_1', timestamp: ts, signature: sign(raw) }, '', NOW)).toBe(false)
  })
})
