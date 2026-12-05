import { Pool, type QueryResultRow } from 'pg'

/**
 * Postgres for the hosted product (accounts, endpoints, scan history).
 * Everything else in this app (reports, leads, leaderboard) stays on KV.
 *
 * DATABASE_URL is the Neon *pooled* connection string. One small pool per
 * serverless instance; Neon's pooler does the real connection sharing.
 */

declare global {
  // eslint-disable-next-line no-var
  var __patchbayPool: Pool | undefined
}

export function dbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL)
}

function pool(): Pool {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set')
  if (!globalThis.__patchbayPool) {
    const url = process.env.DATABASE_URL
    const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
    globalThis.__patchbayPool = new Pool({
      connectionString: url,
      max: 3,
      idleTimeoutMillis: 10_000,
      ssl: local ? undefined : { rejectUnauthorized: true },
    })
  }
  return globalThis.__patchbayPool
}

export async function query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const res = await pool().query<T>(text, params)
  return res.rows
}

export async function one<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params)
  return rows[0] ?? null
}
