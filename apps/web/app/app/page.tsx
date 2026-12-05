import Link from 'next/link'
import { redirect } from 'next/navigation'
import { SEV_CLASS } from '@/components/glow'
import { Hero, History, Onboarding, ScanLog, Stats, Verdict, WhatChanged } from '@/components/hosted/views'
import type { EndpointDashboard } from '@/lib/hosted/dashboard'
import { billingConfigured, syncAccount } from '@/lib/hosted/billing'
import { requireDashboard } from '@/lib/hosted/require'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PREVIEW = 4

export default async function Overview({ searchParams }: { searchParams: { checkout?: string } }) {
  const d = await requireDashboard()
  const { account, findings, newIds } = d

  // Back from checkout: the webhook may not have arrived yet, so ask Polar now.
  if (searchParams.checkout === 'success' && account.plan === 'free' && billingConfigured()) {
    let activated = false
    try {
      const synced = await syncAccount(account.id)
      activated = synced.result === 'synced' && synced.plan !== 'free'
    } catch (e) {
      console.error('checkout return sync failed:', (e as Error).message)
    }
    if (activated) redirect('/app')
  }
  const ed = d.endpoint ? (d as EndpointDashboard) : null
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
      {searchParams.checkout === 'success' && account.plan === 'free' && (
        <p role="status" className="g-glass g-tint-b rounded-2xl px-5 py-4 text-sm">
          Payment received — your plan activates in a few seconds. <Link href="/app" className="text-[#ffb38a] hover:text-white">Refresh</Link>
        </p>
      )}

      <Onboarding d={d} />

      {ed && (
        <>
          <Hero d={ed} />
          <Verdict d={d} />
          <Stats d={d} />
          <History d={d} />
          <section className="grid gap-x-6 gap-y-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-start">
            <div className="flex min-w-0 flex-col gap-8">
              <WhatChanged d={d} />
              <ScanLog d={d} limit={3} />
            </div>
            <div className="flex min-w-0 flex-col gap-4">
            <div className="g-glass p-6">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-2xl">fix first</h2>
                <Link href="/app/findings" className="text-xs text-[#ffb38a] hover:text-white">all {findings.length} findings</Link>
              </div>
              {findings.length === 0 && <p className="mt-3 text-sm text-ink-soft">Nothing open.</p>}
              <ul className="mt-3">
                {findings.slice(0, PREVIEW).map((f, i) => (
                  <li key={`${f.id}-${i}`} className="border-b border-white/[.07] last:border-b-0">
                    <Link href="/app/findings" className="flex items-start justify-between gap-3 py-3 hover:text-white">
                      <span className="min-w-0">
                        <span className="font-mono text-xs text-ink-mute">{f.id}</span>
                        <span className="mt-0.5 block text-sm leading-snug text-ink-soft">{f.title}</span>
                      </span>
                      <span className="flex flex-none items-center gap-2 pt-0.5">
                        {newIds.has(f.id) && <span className="g-sev g-sev-medium">new</span>}
                        <span className={SEV_CLASS[f.severity]}>{f.severity}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
            <Link href="/app/repository" className="g-glass block p-6 hover:border-white/20">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-2xl">source code</h2>
                {d.repo?.github_repo_id ? (
                  <span className="g-sev g-sev-low">connected</span>
                ) : (
                  <span className="g-sev g-sev-info">not connected</span>
                )}
              </div>
              {d.repo?.github_repo_id ? (
                <p className="mt-3 text-sm leading-relaxed text-ink-soft">
                  <span className="break-all font-mono text-xs text-ink">{d.repo.full_name}</span>
                  <br />
                  {d.repoLatest ? `${d.repoLatest.findings?.length ?? 0} findings in code at ${d.repoLatest.sha?.slice(0, 7) ?? 'the last scan'}.` : 'First scan is on its way.'}
                </p>
              ) : (
                <p className="mt-3 text-sm leading-relaxed text-ink-soft">
                  This scan sees what the server shows from outside. Connecting the repository behind it adds what is in the code.
                </p>
              )}
            </Link>
            </div>
          </section>
        </>
      )}
    </main>
  )
}
