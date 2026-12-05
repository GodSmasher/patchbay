import { createHmac, createPrivateKey, createSign, timingSafeEqual } from 'node:crypto'

/**
 * GitHub App client. The app asks for one permission — read access to
 * repository contents — on the repositories the customer picks. We never
 * write to a repository.
 *
 * Env: GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY (PEM),
 *      GITHUB_APP_CLIENT_ID, GITHUB_APP_CLIENT_SECRET, GITHUB_WEBHOOK_SECRET.
 * The app must have "Request user authorization (OAuth) during
 * installation" switched on; see verifyInstallationOwner below for why.
 */

const API_VERSION = '2022-11-28'

// Both exist only so tests can point at a stand-in server.
const apiBase = () => (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '')
const webBase = () => (process.env.GITHUB_WEB_URL || 'https://github.com').replace(/\/$/, '')

export function githubConfigured(): boolean {
  const e = process.env
  return Boolean(e.GITHUB_APP_ID && e.GITHUB_APP_SLUG && e.GITHUB_APP_PRIVATE_KEY && e.GITHUB_APP_CLIENT_ID && e.GITHUB_APP_CLIENT_SECRET && e.GITHUB_WEBHOOK_SECRET)
}

export function installUrl(state: string): string {
  return `${webBase()}/apps/${process.env.GITHUB_APP_SLUG}/installations/new?state=${encodeURIComponent(state)}`
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url')

/** A ten-minute JWT that proves we are the app. */
function appJwt(): string {
  // Vercel stores multi-line values with literal "\n".
  const pem = (process.env.GITHUB_APP_PRIVATE_KEY ?? '').replace(/\\n/g, '\n')
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: process.env.GITHUB_APP_ID }))}`
  const signature = createSign('RSA-SHA256').update(unsigned).sign(createPrivateKey(pem))
  return `${unsigned}.${b64url(signature)}`
}

export class GithubError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function gh<T>(path: string, token: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    method: init?.method ?? 'GET',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': API_VERSION,
      'user-agent': 'patchbay-monitor',
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
  if (!res.ok) throw new GithubError(res.status, `github ${init?.method ?? 'GET'} ${path} → ${res.status}`)
  return (await res.json()) as T
}

/**
 * A one-hour token for one installation, cut down to read-only contents
 * and, when given, to a single repository.
 */
export async function installationToken(installationId: number, repositoryId?: number): Promise<string> {
  const res = await gh<{ token: string }>(`/app/installations/${installationId}/access_tokens`, appJwt(), {
    method: 'POST',
    body: { permissions: { contents: 'read', metadata: 'read' }, ...(repositoryId ? { repository_ids: [repositoryId] } : {}) },
  })
  return res.token
}

export interface GithubRepo {
  id: number
  full_name: string
  private: boolean
  default_branch: string
}

export async function installationRepos(installationId: number): Promise<{ repos: GithubRepo[]; total: number }> {
  const token = await installationToken(installationId)
  const res = await gh<{ total_count: number; repositories: GithubRepo[] }>('/installation/repositories?per_page=100', token)
  return { repos: res.repositories ?? [], total: res.total_count ?? 0 }
}

/**
 * Proves that the person coming back from GitHub may use this installation.
 *
 * GitHub sends the browser back with `installation_id` in the URL, and a
 * URL can be edited: without this check anyone could type the id of
 * someone else's installation and have us scan their private code. The
 * `code` in the same redirect is exchanged for a token of the signed-in
 * GitHub user, and we ask GitHub which installations THAT user can see.
 */
export async function verifyInstallationOwner(code: string, installationId: number): Promise<boolean> {
  const res = await fetch(`${webBase()}/login/oauth/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: process.env.GITHUB_APP_CLIENT_ID, client_secret: process.env.GITHUB_APP_CLIENT_SECRET, code }),
    signal: AbortSignal.timeout(15_000),
    cache: 'no-store',
  })
  if (!res.ok) return false
  const { access_token: userToken } = (await res.json()) as { access_token?: string }
  if (!userToken) return false
  for (let page = 1; page <= 5; page++) {
    const list = await gh<{ installations: Array<{ id: number }> }>(`/user/installations?per_page=100&page=${page}`, userToken)
    if (list.installations.some((i) => i.id === installationId)) return true
    if (list.installations.length < 100) break
  }
  return false
}

export async function headCommit(token: string, fullName: string, branch: string): Promise<{ sha: string; message: string }> {
  const c = await gh<{ sha: string; commit: { message: string } }>(`/repos/${fullName}/commits/${encodeURIComponent(branch)}`, token)
  return { sha: c.sha, message: (c.commit?.message ?? '').split('\n')[0]!.slice(0, 200) }
}

const MAX_TARBALL_BYTES = 60 * 1024 * 1024

/** Downloads the repository at one commit as .tar.gz, refusing oversized ones. */
export async function downloadTarball(token: string, fullName: string, sha: string): Promise<Buffer> {
  const res = await fetch(`${apiBase()}/repos/${fullName}/tarball/${sha}`, {
    headers: { authorization: `Bearer ${token}`, 'x-github-api-version': API_VERSION, 'user-agent': 'patchbay-monitor' },
    signal: AbortSignal.timeout(60_000),
    cache: 'no-store',
  })
  if (!res.ok || !res.body) throw new GithubError(res.status, `github tarball → ${res.status}`)
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length
    if (size > MAX_TARBALL_BYTES) throw new Error('the repository is larger than 60 MB compressed, which is more than we scan')
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

/** GitHub signs webhooks with HMAC-SHA256 of the raw body: `sha256=<hex>`. */
export function verifyGithubSignature(body: string, header: string | null, secret: string): boolean {
  if (!header?.startsWith('sha256=') || !secret) return false
  const given = Buffer.from(header.slice(7), 'hex')
  const expected = createHmac('sha256', secret).update(body).digest()
  return given.length === expected.length && timingSafeEqual(given, expected)
}
