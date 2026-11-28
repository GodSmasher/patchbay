#!/usr/bin/env node
/**
 * PostHog 7-day analytics digest for patchbay-mcp.dev.
 *
 * Pulls pageviews, uniques, top pages, top referrers, bounce rate,
 * session duration, mobile/desktop split, and UTM breakdown for the
 * last 7 days via HogQL /api/projects/:id/query/. Outputs markdown to
 * stdout, ready for Monday digest paste.
 *
 * Usage:
 *   POSTHOG_API_KEY=phx_... node scripts/posthog-weekly-digest.mjs
 *
 * Or configure via the environment's Network secrets so the proxy
 * injects the Authorization header automatically for eu.posthog.com,
 * and run without any env var in the command.
 *
 * Config:
 *   POSTHOG_API_KEY    Personal API key (phx_...). Optional when the
 *                      proxy has it registered as a network secret.
 *   POSTHOG_PROJECT_ID Project id (default: 368037, patchbay EU).
 *   POSTHOG_HOST       API host (default: eu.posthog.com).
 *   DAYS               Window in days (default: 7).
 */

const API_KEY = process.env.POSTHOG_API_KEY
const PROJECT_ID = process.env.POSTHOG_PROJECT_ID ?? '368037'
const HOST = process.env.POSTHOG_HOST ?? 'eu.posthog.com'
const DAYS = Number(process.env.DAYS ?? '7')

const INTERVAL = `INTERVAL ${DAYS} DAY`

async function hogql(query) {
  const res = await fetch(`https://${HOST}/api/projects/${PROJECT_ID}/query/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}),
    },
    body: JSON.stringify({ query: { kind: 'HogQLQuery', query } }),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`HogQL ${res.status}: ${body.slice(0, 400)}`)
  }
  return res.json()
}

function esc(v) {
  if (v == null) return '_(null)_'
  const s = String(v)
  return s.replace(/\|/g, '\\|').slice(0, 120)
}

function table(headers, rows) {
  const hdr = `| ${headers.join(' | ')} |`
  const sep = `| ${headers.map(() => '---').join(' | ')} |`
  const body = rows.map((r) => `| ${r.map(esc).join(' | ')} |`).join('\n')
  return [hdr, sep, body].join('\n')
}

async function main() {
  const now = new Date().toISOString().slice(0, 10)
  const from = new Date(Date.now() - DAYS * 86_400_000).toISOString().slice(0, 10)

  console.error(`[digest] fetching ${DAYS}d window ${from} to ${now} from project ${PROJECT_ID}...`)

  // Totals.
  const totals = await hogql(`
    SELECT
      count() AS pageviews,
      count(DISTINCT person_id) AS uniques
    FROM events
    WHERE event = '$pageview' AND timestamp >= now() - ${INTERVAL}
  `)
  const [pv, uniques] = totals.results[0]

  // Top pages.
  const topPages = await hogql(`
    SELECT
      properties.$pathname AS path,
      count() AS views,
      count(DISTINCT person_id) AS uniques
    FROM events
    WHERE event = '$pageview' AND timestamp >= now() - ${INTERVAL}
    GROUP BY path
    ORDER BY views DESC
    LIMIT 10
  `)

  // Top referrers (domain only, excluding self and direct).
  const topReferrers = await hogql(`
    SELECT
      properties.$referring_domain AS ref,
      count() AS views
    FROM events
    WHERE event = '$pageview'
      AND timestamp >= now() - ${INTERVAL}
      AND properties.$referring_domain NOT IN ('', '$direct', 'patchbay-mcp.dev', 'www.patchbay-mcp.dev')
    GROUP BY ref
    ORDER BY views DESC
    LIMIT 10
  `)

  // Device split.
  const deviceSplit = await hogql(`
    SELECT
      coalesce(nullIf(properties.$device_type, ''), 'unknown') AS device,
      count() AS views
    FROM events
    WHERE event = '$pageview' AND timestamp >= now() - ${INTERVAL}
    GROUP BY device
    ORDER BY views DESC
  `)

  // UTM breakdown.
  const utm = await hogql(`
    SELECT
      coalesce(nullIf(properties.utm_source, ''), '-') AS source,
      coalesce(nullIf(properties.utm_medium, ''), '-') AS medium,
      coalesce(nullIf(properties.utm_campaign, ''), '-') AS campaign,
      count() AS views
    FROM events
    WHERE event = '$pageview'
      AND timestamp >= now() - ${INTERVAL}
      AND (
        nullIf(properties.utm_source, '') IS NOT NULL
        OR nullIf(properties.utm_medium, '') IS NOT NULL
        OR nullIf(properties.utm_campaign, '') IS NOT NULL
      )
    GROUP BY source, medium, campaign
    ORDER BY views DESC
    LIMIT 15
  `)

  // Bounce rate + avg session duration via sessions table.
  const sessionStats = await hogql(`
    SELECT
      count() AS sessions,
      countIf($session_duration IS NOT NULL AND $session_duration > 0) AS timed_sessions,
      round(avg($session_duration), 1) AS avg_duration_s,
      round(100.0 * countIf($pageview_count <= 1) / count(), 1) AS bounce_pct
    FROM sessions
    WHERE min_timestamp >= now() - ${INTERVAL}
  `)
  const [sessions, timedSessions, avgDurationS, bouncePct] = sessionStats.results[0]

  const avgDurationH = avgDurationS
    ? `${Math.floor(avgDurationS / 60)}m ${Math.round(avgDurationS % 60)}s`
    : '-'

  // Output markdown.
  const out = []
  out.push(`# patchbay-mcp.dev — PostHog ${DAYS}d digest (${from} to ${now})`)
  out.push('')
  out.push('## totals')
  out.push(table(
    ['metric', 'value'],
    [
      ['pageviews', pv],
      ['uniques', uniques],
      ['sessions', sessions],
      ['bounce rate', `${bouncePct}%`],
      ['avg session duration', `${avgDurationH} (${avgDurationS}s, n=${timedSessions} timed)`],
    ],
  ))
  out.push('')
  out.push(`## top 10 pages`)
  out.push(table(['path', 'views', 'uniques'], topPages.results))
  out.push('')
  out.push(`## top 10 referrers (excluding direct + self)`)
  if (topReferrers.results.length === 0) {
    out.push('_no non-direct referrers in window_')
  } else {
    out.push(table(['referrer', 'views'], topReferrers.results))
  }
  out.push('')
  out.push(`## device split`)
  out.push(table(['device', 'views'], deviceSplit.results))
  out.push('')
  out.push(`## UTM breakdown`)
  if (utm.results.length === 0) {
    out.push('_no UTM-tagged traffic in window_')
  } else {
    out.push(table(['source', 'medium', 'campaign', 'views'], utm.results))
  }
  out.push('')
  out.push(`_Generated ${new Date().toISOString()} from PostHog project ${PROJECT_ID} on ${HOST}._`)

  console.log(out.join('\n'))
}

main().catch((err) => {
  console.error(`[digest] failed: ${err.message}`)
  process.exit(1)
})
