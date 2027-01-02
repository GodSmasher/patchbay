import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { letterGrade, scoreReport, gradeColor, reportCoverage } from '@patchbay-nebius/audit-core'
import { loadReport } from '@/lib/report-store'
import { watchersForTarget } from '@/lib/lead-store'
import { SubscribeBox } from '@/components/subscribe-box'
import { applyRetirements } from '@/lib/retired-checks'
import type { AuditReport, Finding, Severity } from '@patchbay-nebius/audit-core'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const SEV_ORDER: Severity[] = ['critical', 'high', 'medium', 'low', 'info']

// Without this the report inherits the homepage title. Reports stay out of
// search indexes: they name third-party servers and expire after 90 days.
export async function generateMetadata(props: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const params = await props.params;
  const entry = await loadReport(params.id)
  if (!entry) return { title: 'Report not found · patchbay', robots: { index: false, follow: true } }
  const report = applyRetirements(entry.body as AuditReport)
  const num = scoreReport(report)
  const grade = letterGrade(num)
  let host = report.target
  try {
    host = new URL(report.target).host
  } catch {
    // directory or stdio targets are not URLs; keep the raw target
  }
  // An uploaded report is whatever the caller sent. Its grade stays on the
  // page, under the self-published note, and out of the link preview.
  const title = entry.source === 'cli'
    ? `${host}: self-published MCP audit report · patchbay`
    : `${host}: MCP security grade ${grade} (${num}/100) · patchbay`
  const description = `patchbay audit report for ${host}. ${report.findings.length} findings across authentication, OAuth metadata, scopes and transport.`
  return {
    title,
    description,
    robots: { index: false, follow: true },
    openGraph: { title, description, type: 'article', url: `/report/${entry.id}` },
    twitter: { card: 'summary_large_image', title, description },
  }
}

const SEV_LABEL: Record<Severity, string> = {
  critical: 'Critical',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  info: 'Info',
}

// Pastel chips in paper-tone context: warn-rust for the two risky tiers,
// a yellow for medium, ink-mute for low/info so the eye focuses on the real
// problems instead of being painted red by every finding.
const SEV_CHIP: Record<Severity, string> = {
  critical: 'bg-warn-soft text-warn border-warn/30',
  high: 'bg-warn-soft text-warn border-warn/30',
  medium: 'bg-[#fff7d6] text-[#8a5a00] border-[#e4c16a]/40 dark:bg-[#2b2211] dark:text-[#e2b64a] dark:border-[#e2b64a]/30',
  low: 'bg-paper-card text-ink-soft border-paper-line',
  info: 'bg-paper-card text-ink-mute border-paper-line',
}

const SEV_CARD: Record<Severity, string> = {
  critical: 'border-warn/40 bg-warn-soft',
  high: 'border-warn/40 bg-warn-soft',
  medium: 'border-[#e4c16a]/50 bg-[#fff7d6] dark:border-[#e2b64a]/30 dark:bg-[#2b2211]',
  low: 'border-paper-line bg-paper-card',
  info: 'border-paper-line bg-paper-card',
}

export default async function ReportPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const entry = await loadReport(params.id)
  if (!entry) notFound()

  const report = applyRetirements(entry.body as AuditReport)
  const num = scoreReport(report)
  const grade = letterGrade(num)
  const color = gradeColor(grade)
  const watcherCount = await watchersForTarget(report.target)
  const fromScan = entry.source === 'scan'

  const grouped = SEV_ORDER.reduce<Record<Severity, Finding[]>>((acc, s) => {
    acc[s] = report.findings.filter((f) => f.severity === s)
    return acc
  }, { critical: [], high: [], medium: [], low: [], info: [] })

  const badgeMarkdown = `[![patchbay](https://patchbay-mcp.dev/api/badge/${encodeURIComponent(report.target)}.svg)](https://patchbay-mcp.dev/report/${entry.id})`

  return (
    <main className="min-h-screen bg-paper text-ink px-6 py-16">
      <div className="mx-auto max-w-3xl">
        <nav className="mb-10 text-sm text-ink-mute">
          <Link href="/scan" className="hover:text-ink">patchbay</Link>
          <span className="mx-2">/</span>
          <span className="text-ink-soft">report</span>
          <span className="mx-2">/</span>
          <span className="font-mono text-ink-soft">{entry.id}</span>
        </nav>

        <p className="text-xs uppercase tracking-wider text-ink-mute mb-2">audit report</p>
        <h1 className="text-3xl font-semibold text-ink break-all">{report.target}</h1>
        <p className="mt-2 text-sm text-ink-mute">
          Captured {new Date(entry.storedAt).toLocaleString()} · {(report.durationMs / 1000).toFixed(1)}s
          {watcherCount > 0 && (
            <>
              {' · '}
              <span className="text-ink-soft">
                {watcherCount === 1
                  ? '1 person watching'
                  : `${watcherCount} people watching`}
              </span>
            </>
          )}
        </p>
        {entry.source === 'cli' && (
          <p className="mt-3 rounded border border-paper-line bg-paper-card px-3 py-2 text-xs text-ink-soft">
            Self-published report. Somebody uploaded this result, for example with{' '}
            <code className="font-mono">--publish</code>. patchbay did not run this scan and cannot
            confirm it. For a result from our side,{' '}
            <Link href="/" className="underline underline-offset-2 hover:text-ink">scan the server here</Link>.
          </p>
        )}
        {!entry.source && (
          <p className="mt-3 rounded border border-paper-line bg-paper-card px-3 py-2 text-xs text-ink-soft">
            This report was stored before patchbay recorded where a report comes from, so it has no
            badge.{' '}
            <Link href="/" className="underline underline-offset-2 hover:text-ink">Scan the server again</Link>{' '}
            for a current result.
          </p>
        )}
        {report.snapshot?.remote?.userAuthHeaderUsed && (
          <p className="mt-3 inline-flex items-center gap-2 rounded border border-paper-line bg-paper-card px-3 py-1.5 text-xs text-ink-soft">
            <span>Scanned with user-provided auth header.</span>
            <span className="text-ink-mute">Checks beyond the auth gate had reachability on this run.</span>
          </p>
        )}

        <section className="mt-10 rounded-lg border border-paper-line bg-paper-card p-6">
          <div className="flex flex-wrap items-center gap-6">
            <div
              className="flex h-24 w-24 flex-shrink-0 items-center justify-center rounded-lg text-4xl font-bold text-white shadow-sm"
              style={{ backgroundColor: color }}
            >
              {grade}
            </div>
            <div className="flex-1 min-w-[12rem]">
              <p className="text-4xl font-semibold text-ink">
                {num}<span className="text-xl text-ink-mute"> / 100</span>
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {SEV_ORDER.filter((s) => report.summary[s] > 0).map((s) => (
                  <span
                    key={s}
                    className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs ${SEV_CHIP[s]}`}
                  >
                    {report.summary[s]} {SEV_LABEL[s]}
                  </span>
                ))}
                {report.findings.length === 0 && (
                  <span className="text-sm text-signal">All clean</span>
                )}
              </div>
            </div>
          </div>
        </section>

        {fromScan && (
        <section className="mt-10 rounded-lg border border-paper-line bg-paper-card p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-ink">Embed this badge</h2>
              <p className="mt-1 text-xs text-ink-mute">
                Follows the latest scan of this target on patchbay-mcp.dev.
              </p>
            </div>
            <img
              src={`/api/badge/${encodeURIComponent(report.target)}.svg`}
              alt="patchbay score badge"
              className="h-6"
            />
          </div>
          <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded border border-paper-line bg-paper px-3 py-2 text-xs text-ink-soft code">
{badgeMarkdown}
          </pre>
        </section>
        )}

        {reportCoverage(report).notChecked.length > 0 && (
          <section className="mt-10 rounded-lg border border-paper-line bg-paper-card p-6">
            <p className="text-sm font-medium text-ink">Not checked on this scan</p>
            <ul className="mt-2 list-disc pl-5 text-sm text-ink-soft">
              {reportCoverage(report).notChecked.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-ink-soft">The grade covers only what the scan could see.</p>
          </section>
        )}

        {report.findings.length === 0 ? (
          <section className="mt-10 rounded-lg border border-paper-line bg-paper-card p-6 text-center">
            <p className="text-ink">
              {reportCoverage(report).notChecked.length > 0
                ? 'No findings in what was checked.'
                : 'No findings. Every check passed on this scan.'}
            </p>
          </section>
        ) : (
          SEV_ORDER.map((sev) =>
            grouped[sev].length ? (
              <section key={sev} className="mt-10">
                <div className="mb-4 flex items-center gap-3">
                  <h2 className="text-lg font-semibold uppercase tracking-wider text-ink">
                    {SEV_LABEL[sev]}
                  </h2>
                  <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs ${SEV_CHIP[sev]}`}>
                    {grouped[sev].length}
                  </span>
                </div>
                <div className="space-y-4">
                  {grouped[sev].map((f, i) => (
                    <article key={i} className={`rounded-lg border p-5 ${SEV_CARD[sev]}`}>
                      <div className="mb-3 flex flex-wrap items-baseline gap-2">
                        <span className="font-mono text-sm text-ink-mute">{f.id}</span>
                        <h3 className="text-base font-semibold text-ink">{f.title}</h3>
                      </div>
                      <p className="whitespace-pre-wrap text-sm text-ink-soft">{f.evidence}</p>
                      <div className="mt-4 rounded border border-paper-line bg-paper px-4 py-3">
                        <p className="mb-1 text-xs font-medium uppercase tracking-wider text-ink-mute">Fix</p>
                        <p className="text-sm text-ink">{f.fix}</p>
                      </div>
                      <p className="mt-3 text-xs text-ink-mute">
                        Severity {f.severity} · Confidence {f.confidence} ·{' '}
                        <a href={f.docsUrl} className="text-ink-soft underline underline-offset-4 hover:text-ink">
                          docs
                        </a>
                      </p>
                    </article>
                  ))}
                </div>
              </section>
            ) : null,
          )
        )}

        <footer className="mt-16 border-t border-paper-line pt-6">
          <p className="text-sm text-ink-mute">
            Generated by{' '}
            <Link href="/scan" className="text-ink-soft underline underline-offset-4 hover:text-ink">
              patchbay audit
            </Link>
            . Open source and free. Reproduce this report with the CLI:
          </p>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-all rounded border border-paper-line bg-paper px-3 py-2 text-xs text-ink-soft code">
{`npx -y @patchbay-nebius/agent audit ${report.target}`}
          </pre>
        </footer>

        <section className="mt-12 rounded border border-paper-line bg-paper-card p-6">
          <h2 className="text-lg font-semibold text-ink">Scan your own MCP server</h2>
          <p className="mt-2 text-sm text-ink-soft">
            Paste a server URL and get a report like this one in a few seconds. Free, no account.
          </p>
          <Link
            href="/scan"
            className="mt-4 inline-block rounded bg-ink px-4 py-2 font-medium text-paper hover:opacity-90"
          >
            Run a scan
          </Link>
        </section>

        <SubscribeBox page="/report" />
      </div>
    </main>
  )
}
