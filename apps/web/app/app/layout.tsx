import type { Metadata } from 'next'
import type { NavItem } from '@/components/hosted/app-nav'
import { AppShell } from '@/components/hosted/app-shell'
import { loadDashboard } from '@/lib/hosted/dashboard'

export const metadata: Metadata = {
  title: 'patchbay monitor',
  robots: { index: false, follow: false },
}

export const dynamic = 'force-dynamic'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const d = await loadDashboard()
  const nav: NavItem[] = [{ href: '/app', label: 'overview' }]
  if (d?.endpoint) {
    nav.push(
      { href: '/app/findings', label: 'findings', count: d.findings.length, hot: d.findings.some((f) => f.severity === 'critical' || f.severity === 'high') },
      { href: '/app/tools', label: 'tools', count: d.tools.length },
      d.githubLive
        ? { href: '/app/repository', label: 'repository', ...(d.repoLatest ? { count: d.repoLatest.findings?.length ?? 0, hot: (d.repoLatest.findings ?? []).some((f) => f.severity === 'critical' || f.severity === 'high') } : {}) }
        : { href: '/app/repository', label: 'repository', tag: 'soon' },
      { href: '/app/history', label: 'history' },
      { href: '/app/report', label: 'report' },
      { href: '/app/settings', label: 'settings' },
    )
  }
  return (
    <AppShell
      account={
        d && {
          email: d.account.email,
          plan: d.limits.label,
          founding: d.account.founding,
          hasBilling: Boolean(d.account.billingCustomerId),
        }
      }
      endpoint={d?.endpoint ? { host: new URL(d.endpoint.url).host, grade: d.latestOk?.grade ?? null, score: d.latestOk?.score ?? null } : null}
      nav={nav}
    >
      {children}
    </AppShell>
  )
}
