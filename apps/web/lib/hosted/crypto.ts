import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

/**
 * AES-256-GCM for customer bearer tokens at rest.
 *
 * PATCHBAY_SECRETS_KEY is 32 random bytes, base64 (`openssl rand -base64 32`).
 * Stored format: v1.<iv>.<tag>.<ciphertext>, all base64url. Without the key
 * we refuse to store a token rather than keep it in plain text.
 */

function key(): Buffer | null {
  const raw = process.env.PATCHBAY_SECRETS_KEY
  if (!raw) return null
  const buf = Buffer.from(raw, 'base64')
  return buf.length === 32 ? buf : null
}

export function secretsConfigured(): boolean {
  return key() !== null
}

export function encryptSecret(plain: string): string {
  const k = key()
  if (!k) throw new Error('PATCHBAY_SECRETS_KEY must be 32 bytes, base64')
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', k, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.')
}

export function decryptSecret(stored: string): string {
  const k = key()
  if (!k) throw new Error('PATCHBAY_SECRETS_KEY must be 32 bytes, base64')
  const [v, iv, tag, ct] = stored.split('.')
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('unknown secret format')
  const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64url'))
  decipher.setAuthTag(Buffer.from(tag, 'base64url'))
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8')
}

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}
