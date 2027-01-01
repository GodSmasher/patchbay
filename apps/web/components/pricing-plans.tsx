'use client'

import { useState } from 'react'
import Link from 'next/link'
import { MONITOR_START_URL, useLaunched } from '@/lib/launch'

/**
 * Plan cards for /pricing with the monthly / yearly switch. Hosted plans are
 * not live yet, so their buttons lead to the founding waitlist.
 */
export function PricingPlans() {
  const live = useLaunched()
  const [yearly, setYearly] = useState(false)

  return (
    <>
      <div className="flex justify-center">
        <div role="group" aria-label="Billing period" className="inline-flex rounded-full border border-white/[.12] bg-[rgba(18,18,22,.8)] p-1">
          <button
            type="button"
            aria-pressed={!yearly}
            onClick={() => setYearly(false)}
            className={`rounded-full px-5 py-2 text-[13px] font-medium ${!yearly ? 'bg-white text-black' : 'text-ink-soft hover:text-white'}`}
          >
            monthly
          </button>
          <button
            type="button"
            aria-pressed={yearly}
            onClick={() => setYearly(true)}
            className={`rounded-full px-5 py-2 text-[13px] font-medium ${yearly ? 'bg-white text-black' : 'text-ink-soft hover:text-white'}`}
          >
            yearly · save 17%
          </button>
        </div>
      </div>

      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="g-glass flex flex-col gap-5 p-6">
          <div>
            <p className="font-display text-[26px]">free</p>
            <p className="mt-1 text-[13px] text-ink-mute">CLI &amp; one-off scans</p>
          </div>
          <p className="font-display text-[48px] leading-none">$0</p>
          <ul className="flex flex-col gap-2 text-[13.5px] text-ink-soft">
            <li>Every check, on demand</li>
            <li>SARIF + CI fail gate</li>
            <li>Shareable report, 90 days</li>
            <li>Community support</li>
          </ul>
          <Link href="/scan" className="g-btn g-btn-ghost mt-auto">scan a server</Link>
        </div>

        <div className="g-glass g-tint-b flex flex-col gap-5 p-6">
          <div>
            <p className="font-display text-[26px]">single</p>
            <p className="mt-1 text-[13px] text-ink-mute">one server, watched</p>
          </div>
          {yearly ? (
            <div>
              <p className="whitespace-nowrap"><span className="font-display text-[48px] leading-none">$299</span><span className="text-sm text-ink-mute"> / year</span></p>
              <p className="mt-1.5 font-mono text-[11.5px] text-[#ffb38a]">founding 100: $149 / year</p>
            </div>
          ) : (
            <div>
              <p className="whitespace-nowrap"><span className="font-display text-[48px] leading-none">$29.99</span><span className="text-sm text-ink-mute"> / month</span></p>
              <p className="mt-1.5 font-mono text-[11.5px] text-ink-mute">or $299 billed yearly</p>
            </div>
          )}
          <ul className="flex flex-col gap-2 text-[13.5px] text-ink-soft">
            <li>1 endpoint</li>
            <li>Rescan once a week + diff</li>
            <li>History &amp; trends</li>
            <li>An email when something gets worse</li>
            <li>Private auth headers</li>
            <li>Priority support</li>
          </ul>
          {live
            ? <a href={MONITOR_START_URL} data-umami-event="start-trial" data-umami-event-source="pricing-single" className="g-btn g-btn-w mt-auto">start 7-day free trial</a>
            : <Link href="/early-access?ref=pricing-single" className="g-btn g-btn-w mt-auto">opens january 1 · join waitlist</Link>}
        </div>

        <div className="g-glass g-tint-o relative flex flex-col gap-5 border-[rgba(255,138,85,.45)] p-6">
          <span className="g-sev g-sev-critical absolute right-5 top-5">most teams</span>
          <div>
            <p className="font-display text-[26px]">team</p>
            <p className="mt-1 text-[13px] text-ink-mute">your whole fleet</p>
          </div>
          <div>
            <p className="whitespace-nowrap"><span className="font-display text-[48px] leading-none">$149</span><span className="text-sm text-ink-mute"> / month</span></p>
            <p className="mt-1.5 font-mono text-[11.5px] text-ink-mute">yearly billing on request</p>
          </div>
          <ul className="flex flex-col gap-2 text-[13.5px] text-ink-soft">
            <li>Up to 10 endpoints</li>
            <li>Rescan every day</li>
            <li>Alerts in Slack &amp; email, your own rules</li>
            <li>Seats for the team</li>
            <li>Fleet overview</li>
            <li>Everything in single</li>
          </ul>
          {live
            ? <a href={MONITOR_START_URL} data-umami-event="start-trial" data-umami-event-source="pricing-team" className="g-btn g-btn-o mt-auto">start</a>
            : <Link href="/early-access?ref=pricing-team" className="g-btn g-btn-o mt-auto">opens january 1 · join waitlist</Link>}
        </div>

        <div className="g-glass flex flex-col gap-5 p-6">
          <div>
            <p className="font-display text-[26px]">enterprise</p>
            <p className="mt-1 text-[13px] text-ink-mute">bigger fleets, stricter rules</p>
          </div>
          <p className="font-display text-[48px] leading-none">custom</p>
          <ul className="flex flex-col gap-2 text-[13.5px] text-ink-soft">
            <li>SSO</li>
            <li>More endpoints</li>
            <li>SLA</li>
            <li>Self-hosted option</li>
          </ul>
          <a href="mailto:hello@patchbay-mcp.dev?subject=patchbay%20enterprise" className="g-btn g-btn-ghost mt-auto">talk to us</a>
        </div>
      </div>
    </>
  )
}
