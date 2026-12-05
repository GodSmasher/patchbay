import Link from 'next/link'
import { inter, jost } from '@/components/glow-fonts'
import { gradeClass } from '@/components/glow'
import { AppNav, type NavItem } from '@/components/hosted/app-nav'
import { AccountBar } from '@/components/hosted/forms'

/**
 * Frame of the hosted product. Deliberately not the marketing SiteShell:
 * /app is a tool of its own. Signed in, it is a sidebar layout (a tab row
 * on phones); signed out (login, verify) it is a bare frame.
 */

export interface ShellAccount {
  email: string
  plan: string
  founding: boolean
  hasBilling: boolean
}

export interface ShellEndpoint {
  host: string
  grade: string | null
  score: number | null
}

function Wordmark() {
  return (
    <Link href="/app" className="flex flex-none items-center gap-2.5 text-sm text-ink hover:text-white">
      <span aria-hidden="true" className="g-dot" />
      patchbay
      <span className="rounded-full border border-white/15 px-2 py-px font-mono text-[10px] uppercase tracking-wider text-ink-soft">monitor</span>
    </Link>
  )
}

function HelpLinks({ className }: { className: string }) {
  return (
    <nav aria-label="Help" className={className}>
      <a href="/docs" target="_blank" rel="noopener" className="hover:text-white">check reference</a>
      <a href="/privacy" target="_blank" rel="noopener" className="hover:text-white">privacy</a>
    </nav>
  )
}

export function AppShell({
  account,
  endpoint,
  nav,
  children,
}: {
  account: ShellAccount | null
  endpoint: ShellEndpoint | null
  nav: NavItem[]
  children: React.ReactNode
}) {
  const fonts = `glow ${jost.variable} ${inter.variable}`

  if (!account) {
    return (
      <div className={`${fonts} flex min-h-screen flex-col`}>
        <header className="relative z-20 mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-5 sm:px-8">
          <Wordmark />
          <Link href="/audit" className="text-[13px] text-ink-soft hover:text-white">patchbay-mcp.dev</Link>
        </header>
        <div className="flex-1">{children}</div>
      </div>
    )
  }

  return (
    <div className={`${fonts} min-h-screen lg:grid lg:grid-cols-[256px_minmax(0,1fr)]`}>
      {/* desktop: sidebar */}
      <aside className="sticky top-0 hidden h-screen flex-col gap-6 border-r border-white/[.08] bg-[#08080a] p-4 lg:flex">
        <div className="px-2 pt-2"><Wordmark /></div>

        {endpoint && (
          <div className="rounded-2xl border border-white/[.08] bg-white/[.03] p-3.5">
            <p className="text-[11px] uppercase tracking-[.14em] text-ink-mute">monitoring</p>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="min-w-0 truncate font-mono text-[13px] text-ink" title={endpoint.host}>{endpoint.host}</span>
              {endpoint.grade && <span className={gradeClass(endpoint.grade)}>{endpoint.grade}</span>}
            </div>
          </div>
        )}

        <AppNav items={nav} orientation="side" />

        <div className="mt-auto flex flex-col gap-4">
          <HelpLinks className="flex flex-col gap-2 px-3 text-xs text-ink-mute" />
          <div className="border-t border-white/[.08] pt-4">
            <AccountBar email={account.email} plan={account.plan} founding={account.founding} hasBilling={account.hasBilling} layout="stack" />
          </div>
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-col">
        {/* phone and tablet: top bar and tab row */}
        <header className="sticky top-0 z-30 border-b border-white/[.08] bg-black/85 backdrop-blur lg:hidden">
          <div className="flex h-14 items-center justify-between gap-3 px-4">
            <Wordmark />
            <AccountBar email={account.email} plan={account.plan} founding={account.founding} hasBilling={account.hasBilling} layout="row" />
          </div>
          {nav.length > 1 && <AppNav items={nav} orientation="top" />}
        </header>

        <div className="flex-1">{children}</div>

        <footer className="border-t border-white/[.08] px-5 py-4 text-xs text-ink-mute sm:px-8 lg:px-10">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
            <span>Scans read metadata and the tool list. They never call a tool.</span>
            <HelpLinks className="flex gap-5 lg:hidden" />
          </div>
        </footer>
      </div>
    </div>
  )
}
