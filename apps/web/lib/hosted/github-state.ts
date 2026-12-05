import { SignJWT, jwtVerify } from 'jose'

/**
 * The `state` we hand to GitHub when sending someone to install the app.
 * It comes back in the redirect and ties that redirect to the account and
 * endpoint that started it, so a link prepared by someone else cannot
 * attach a repository to your account.
 */

const AUDIENCE = 'github-install'

function secret(): Uint8Array {
  const raw = process.env.PATCHBAY_SESSION_SECRET
  if (!raw || raw.length < 32) throw new Error('PATCHBAY_SESSION_SECRET must be set (32+ chars)')
  return new TextEncoder().encode(raw)
}

export async function signInstallState(accountId: string, endpointId: string): Promise<string> {
  return new SignJWT({ ep: endpointId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(accountId)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(secret())
}

export async function readInstallState(state: string): Promise<{ accountId: string; endpointId: string } | null> {
  try {
    const { payload } = await jwtVerify(state, secret(), { algorithms: ['HS256'], audience: AUDIENCE })
    if (!payload.sub || typeof payload.ep !== 'string') return null
    return { accountId: payload.sub, endpointId: payload.ep }
  } catch {
    return null
  }
}
