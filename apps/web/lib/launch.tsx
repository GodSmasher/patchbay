'use client'

import { useEffect, useState, type ReactNode } from 'react'

/**
 * Launch of the hosted plans: 1 January 2027, 00:00 US Eastern (05:00 UTC).
 *
 * Everything that says "waitlist" or "launches in January" before that
 * moment and "start" after it reads this one switch. Pages are built
 * ahead of time, so the switch runs in the browser: a visitor who has the
 * page open at midnight sees it flip without reloading, and nobody has to
 * deploy at that hour.
 *
 * NEXT_PUBLIC_LAUNCHED is set by next.config at build time, so a build made
 * after the launch renders the live state straight into the HTML.
 *
 * To look at the live state before the launch, open any page with
 * `?launch=preview`. It stays on for the tab until it is closed.
 */
export const LAUNCH_AT = Date.UTC(2027, 0, 1, 5, 0, 0)

/** Where the hosted product lives. Set NEXT_PUBLIC_MONITOR_URL to move it. */
export const MONITOR_URL = (process.env.NEXT_PUBLIC_MONITOR_URL || 'https://patchbay-audit-glow.vercel.app').replace(/\/$/, '')
export const MONITOR_START_URL = `${MONITOR_URL}/app/login`

const BUILT_LIVE = process.env.NEXT_PUBLIC_LAUNCHED === '1'

function previewRequested(): boolean {
  try {
    if (new URLSearchParams(window.location.search).get('launch') === 'preview') {
      window.sessionStorage.setItem('patchbay-launch-preview', '1')
      return true
    }
    return window.sessionStorage.getItem('patchbay-launch-preview') === '1'
  } catch {
    return false
  }
}

export function useLaunched(): boolean {
  // Starts from the build-time value so server HTML and first client render
  // agree; the effect then applies the visitor's clock.
  const [live, setLive] = useState(BUILT_LIVE)
  useEffect(() => {
    if (previewRequested() || Date.now() >= LAUNCH_AT) { setLive(true); return }
    const wait = LAUNCH_AT - Date.now()
    // setTimeout overflows past ~24.8 days; re-check once a minute instead.
    const id = window.setInterval(() => { if (Date.now() >= LAUNCH_AT) { setLive(true); window.clearInterval(id) } }, Math.min(60_000, Math.max(1_000, wait)))
    return () => window.clearInterval(id)
  }, [])
  return live
}

/** Renders `before` until the launch and `after` from then on. */
export function Launched({ before = null, after = null }: { before?: ReactNode; after?: ReactNode }) {
  return <>{useLaunched() ? after : before}</>
}

/** One-line notice for pages whose body still describes the waitlist. */
export function LiveNotice({ className = '' }: { className?: string }) {
  if (!useLaunched()) return null
  return (
    <div className={`g-glass g-tint-o flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[rgba(255,138,85,.45)] p-4 ${className}`}>
      <p className="text-sm text-ink">
        <span className="font-display text-base">patchbay monitor is live.</span>{' '}
        <span className="text-ink-soft">Scheduled rescans, change alerts and history for your MCP servers. 7 days free on the single plan.</span>
      </p>
      <a href={MONITOR_START_URL} data-umami-event="start-trial" data-umami-event-source="live-notice" className="g-btn g-btn-w">start free trial</a>
    </div>
  )
}
