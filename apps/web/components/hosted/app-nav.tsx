'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export interface NavItem {
  href: string
  label: string
  count?: number
  /** Marks the count as something that needs attention. */
  hot?: boolean
  /** Small label instead of a count, e.g. "soon". */
  tag?: string
}

export function AppNav({ items, orientation }: { items: NavItem[]; orientation: 'side' | 'top' }) {
  const path = usePathname() ?? ''
  const isOn = (href: string) => (href === '/app' ? path === '/app' : path.startsWith(href))
  const side = orientation === 'side'
  return (
    <nav aria-label="Dashboard" className={side ? 'flex flex-col gap-1' : 'flex gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none]'}>
      {items.map((n) => (
        <Link
          key={n.href}
          href={n.href}
          aria-current={isOn(n.href) ? 'page' : undefined}
          className={[
            'flex flex-none items-center justify-between gap-3 rounded-xl text-[14px] transition-colors',
            side ? 'px-3 py-2.5' : 'px-3.5 py-2',
            isOn(n.href) ? 'bg-white/[.08] text-white' : 'text-ink-soft hover:bg-white/[.04] hover:text-white',
          ].join(' ')}
        >
          {n.label}
          {n.count !== undefined && (
            <span className={`rounded-full px-2 py-px font-mono text-[11px] tabular-nums ${n.hot ? 'bg-[#ff6a2b] text-black' : 'bg-white/10 text-ink-soft'}`}>{n.count}</span>
          )}
          {n.tag && <span className="rounded-full border border-dashed border-white/25 px-2 py-px font-mono text-[10px] uppercase tracking-wider text-ink-mute">{n.tag}</span>}
        </Link>
      ))}
    </nav>
  )
}
