import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { GlowShape } from '@/components/glow'
import { inter, jost } from '@/components/glow-fonts'
import { isCurrent, publicStatus } from '@/lib/hosted/public-status'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The owner decides who gets the link; we do not put their host into search engines.
export const metadata: Metadata = { title: 'Security status · patchbay', robots: { index: false, follow: false } }

const day = (d: Date) => d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' })

/**
 * Public status page of a monitored endpoint. Shows only the host, the
 * grade and when we last scanned — see lib/hosted/public-status.ts.
 */
export default async function StatusPage({ params }: { params: { slug: string } }) {
  const s = await publicStatus(params.slug)
  if (!s) notFound()
  const current = isCurrent(s)
  return (
    <div className={`glow ${jost.variable} ${inter.variable} flex min-h-screen flex-col`}>
      <header className="relative z-20 mx-auto flex h-14 w-full max-w-4xl items-center justify-between px-5 sm:px-8">
        <Link href="/audit" className="flex items-center gap-2.5 text-sm text-ink hover:text-white">
          <span aria-hidden="true" className="g-dot" />
          patchbay
        </Link>
        <span className="text-xs text-ink-mute">security status</span>
      </header>

      <main className="relative mx-auto flex w-full max-w-4xl flex-1 flex-col gap-10 px-5 py-12 sm:px-8">
        <section className="grid gap-8 md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:items-center">
          <div className="min-w-0">
            <p className="g-eyebrow">{current ? 'monitored by patchbay' : 'monitoring paused'}</p>
            <h1 className="mt-5 break-words text-[clamp(40px,7vw,72px)] leading-[.95]">{s.host}</h1>
            <p className="mt-5 max-w-md text-[15px] leading-relaxed text-ink-soft">
              {current
                ? `This MCP server is scanned every ${s.everyDays === 1 ? 'day' : `${s.everyDays} days`} for security problems. The grade is from the latest scan.`
                : 'This MCP server is not being scanned at the moment, so there is no current grade to show.'}
            </p>
          </div>
          {current && (
            <div className="relative flex h-[280px] flex-col items-center justify-center">
              <GlowShape className="inset-x-0 top-1 mx-auto h-[270px] w-[270px]" />
              <span className="font-display relative z-10 text-[140px] font-light leading-[.85]">{s.grade}</span>
              <span className="relative z-10 text-sm text-ink-soft">score <b className="font-semibold tabular-nums text-white">{s.score}</b> / 100</span>
            </div>
          )}
        </section>

        <dl className="grid gap-3 sm:grid-cols-3">
          <div className="g-glass rounded-[18px] p-5">
            <dt className="text-xs text-ink-mute">last scan</dt>
            <dd className="mt-2 text-lg text-ink">{s.scannedAt ? day(s.scannedAt) : 'none yet'}</dd>
          </div>
          <div className="g-glass rounded-[18px] p-5">
            <dt className="text-xs text-ink-mute">monitored since</dt>
            <dd className="mt-2 text-lg text-ink">{day(s.since)}</dd>
          </div>
          <div className="g-glass rounded-[18px] p-5">
            <dt className="text-xs text-ink-mute">scan interval</dt>
            <dd className="mt-2 text-lg text-ink">{current ? (s.everyDays === 1 ? 'daily' : `every ${s.everyDays} days`) : 'paused'}</dd>
          </div>
        </dl>

        <section className="g-glass p-6 text-sm leading-relaxed text-ink-soft">
          <h2 className="text-2xl text-ink">what the grade means</h2>
          <p className="mt-3">
            patchbay checks how an MCP server handles sign-in, tokens, transport and the tools it offers to AI agents. A+ is 95 points or more out of 100, A 85, B 75, C 60, D 40. Each finding costs points by severity.
          </p>
          <p className="mt-3">
            A grade is what an outside scan could see on that day. It is not a certificate and not a guarantee.{' '}
            <Link href="/docs" className="text-[#ffb38a] hover:text-white">See every check</Link>.
          </p>
        </section>
      </main>

      <footer className="mx-auto w-full max-w-4xl px-5 py-6 text-xs text-ink-mute sm:px-8">
        <Link href="/scan" className="hover:text-white">Scan your own MCP server for free</Link>
      </footer>
    </div>
  )
}
