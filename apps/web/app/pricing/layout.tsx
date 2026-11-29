import type { Metadata } from 'next'
import { SiteShell } from '@/components/site-shell'

const TITLE = 'Pricing: hosted MCP security scans · patchbay'
const DESCRIPTION =
  'The CLI and browser scan stay free. Single: $29.99/month, weekly rescans and an email when something gets worse. Team: $149/month, up to 10 endpoints, daily rescans, Slack and email alerts. Coming soon.'

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/pricing' },
  openGraph: { type: 'website', url: '/pricing', title: TITLE, description: DESCRIPTION, siteName: 'patchbay' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, creator: '@GodSmasher' },
}

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <SiteShell>{children}</SiteShell>
}
