import Link from 'next/link'
import { GlowShape } from '@/components/glow'
import { PricingPlans } from '@/components/pricing-plans'
import { Launched } from '@/lib/launch'

const Y = 'yes'
const N = 'no'

// [label, free, single, team, enterprise]; 'yes' / 'no' render as ticks.
const ROWS: [string, string, string, string, string][] = [
  ['endpoints', '—', '1', 'up to 10', 'custom'],
  ['scan + findings', Y, Y, Y, Y],
  ['SARIF / CI fail gate', Y, Y, Y, Y],
  ['rescan', '—', 'weekly', 'daily', 'daily or custom'],
  ['diff — what changed', N, Y, Y, Y],
  ['history & trends', N, Y, Y, Y],
  ['alerts', '—', 'email, when it gets worse', 'Slack + email, custom rules', 'Slack, email, webhook'],
  ['fleet overview', N, N, Y, Y],
  ['dashboard', 'limited', 'full', 'full', 'full'],
  ['private auth headers', 'limited', Y, Y, Y],
  ['SSO', N, N, N, Y],
  ['self-hosted option', N, N, N, Y],
  ['support', 'community', 'priority', 'priority', 'SLA'],
]

const FAQ: { q: string; a: string }[] = [
  {
    q: 'When can I sign up?',
    a: 'Hosted plans open on January 1, 2027, at midnight US Eastern time. From then on you start directly, with 7 days free on the single plan.',
  },
  {
    q: 'What counts as an endpoint?',
    a: 'One MCP server URL we rescan, e.g. https://mcp.example.com/mcp. Staging and production are two endpoints.',
  },
  {
    q: 'How often do you rescan?',
    a: 'Single rescans once a week and emails you when something got worse. Team rescans every day and alerts in Slack and email, by rules you set.',
  },
  {
    q: 'Does the CLI stay free?',
    a: 'Yes. The CLI, the GitHub Action and the browser scan stay MIT licensed. Paid plans add what needs a server: rescans, diffs, history and alerts.',
  },
  {
    q: 'What is the founding price?',
    a: 'The first 100 teams get single for $149 a year instead of $299.',
  },
]

function Cell({ v }: { v: string }) {
  if (v === Y) {
    return <span aria-label="included" className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-white text-xs text-black">✓</span>
  }
  if (v === N) {
    return <span aria-label="not included" className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full border border-white/20 text-xs text-ink-mute">–</span>
  }
  return <span className="text-[13px]">{v}</span>
}

export default function PricingPage() {
  return (
    <main>
      <section className="relative">
        <GlowShape className="inset-x-0 top-[-30px] mx-auto h-[340px] w-[340px] lg:h-[460px] lg:w-[560px]" />
        <div className="relative z-10 mx-auto flex max-w-6xl flex-col items-center gap-6 px-5 pb-10 pt-20 text-center sm:px-8">
          <span className="g-eyebrow"><Launched before="pricing · hosted plans open january 1" after="pricing · hosted plans are live" /></span>
          <h1 className="text-[clamp(52px,9vw,104px)] leading-[.92]">
            the scan is free.
            <br />
            watching it is not.
          </h1>
          <p className="max-w-xl text-[17px] leading-relaxed text-ink-soft">
            The CLI and the browser scan stay MIT and free. You pay when we keep rescanning your
            servers, tell you what changed, and keep the history.
          </p>
        </div>
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-5 sm:px-8">
        <Link
          href="/early-access?ref=pricing-banner"
          className="g-glass g-tint-o mb-8 flex flex-col gap-3 rounded-[28px] px-6 py-4 sm:flex-row sm:items-center sm:justify-between sm:rounded-full"
        >
          <span className="flex flex-wrap items-center gap-3 text-sm">
            <span className="g-sev g-sev-critical">founding 100</span>
            <span>
              Single for <b className="font-semibold">$149 a year</b> instead of $299 — for the first 100 teams.
            </span>
          </span>
          <span className="whitespace-nowrap text-[13px] text-[#ffb38a]">claim a spot →</span>
        </Link>
        <PricingPlans />
      </section>

      <section className="relative z-10 mx-auto max-w-6xl px-5 pt-24 sm:px-8">
        <h2 className="text-center text-[clamp(38px,6vw,52px)] leading-none">compare</h2>
        <div className="g-glass mt-8 overflow-x-auto px-6 pb-3 pt-2">
          <table className="w-full min-w-[720px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-white/15 text-[11px] uppercase tracking-[.12em] text-ink-mute">
                <th scope="col" className="py-3 text-left font-normal"><span className="sr-only">feature</span></th>
                <th scope="col" className="py-3 font-normal">free</th>
                <th scope="col" className="py-3 font-normal">single</th>
                <th scope="col" className="py-3 font-normal text-[#ffb38a]">team</th>
                <th scope="col" className="py-3 font-normal">enterprise</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map(([label, ...cells]) => (
                <tr key={label} className="border-b border-white/[.07] last:border-b-0">
                  <th scope="row" className="py-3.5 text-left font-normal text-ink-soft">{label}</th>
                  {cells.map((c, i) => (
                    <td key={i} className="px-2 py-3.5 text-center"><Cell v={c} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="relative z-10 mx-auto grid max-w-6xl gap-10 px-5 pb-10 pt-24 sm:px-8 lg:grid-cols-[4fr_8fr]">
        <h2 className="text-[clamp(38px,6vw,52px)] leading-none">questions</h2>
        <div className="flex flex-col gap-3">
          {FAQ.map((f, i) => (
            <details key={f.q} className="g-glass rounded-[18px] p-6" open={i === 0}>
              <summary className="font-display cursor-pointer text-xl">{f.q}</summary>
              <p className="mt-3 text-sm leading-relaxed text-ink-soft">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  )
}
