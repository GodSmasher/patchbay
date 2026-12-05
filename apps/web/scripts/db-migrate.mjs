// Applies db/schema.sql to DATABASE_URL. Idempotent.
//   DATABASE_URL=postgres://… npm run db:migrate -w apps/web
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const url = process.env.DATABASE_URL
if (!url) {
  console.error('DATABASE_URL is not set')
  process.exit(1)
}
const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url)
const client = new pg.Client({ connectionString: url, ssl: local ? undefined : { rejectUnauthorized: true } })
const sql = readFileSync(fileURLToPath(new URL('../db/schema.sql', import.meta.url)), 'utf8')
await client.connect()
try {
  await client.query(sql)
  console.log('schema applied')
} finally {
  await client.end()
}
