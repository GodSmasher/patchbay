import { BillingButton, EndpointActions, PublicStatusSettings } from '@/components/hosted/forms'
import { PageTitle } from '@/components/hosted/views'
import { requireEndpoint } from '@/lib/hosted/require'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

export default async function SettingsPage() {
  const d = await requireEndpoint()
  const { account, endpoint, limits, privateAuth } = d
  const pageUrl = endpoint.public_slug ? `${BASE}/status/${endpoint.public_slug}` : null
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
      <PageTitle eyebrow={new URL(endpoint.url).host} title="settings" />
      <section className="grid gap-4 lg:grid-cols-2 lg:items-start">
        <div className="g-glass g-tint-b p-6">
          <h2 className="text-2xl">endpoint</h2>
          <p className="mb-5 mt-2 break-all font-mono text-xs text-ink-mute">{endpoint.url}</p>
          <EndpointActions id={endpoint.id} alertsEnabled={endpoint.alerts_enabled} hasToken={Boolean(endpoint.auth_token_enc)} privateAuth={privateAuth} canScan={limits.maxEndpoints > 0} />
        </div>
        <div className="g-glass p-6">
          <h2 className="text-2xl">plan</h2>
          <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-ink-mute">account</dt>
            <dd className="break-all font-mono text-xs leading-5 text-ink-soft">{account.email}</dd>
            <dt className="text-ink-mute">plan</dt>
            <dd className="text-ink-soft">{limits.label}{account.founding && account.plan !== 'free' ? ' · founding price' : ''}</dd>
            <dt className="text-ink-mute">rescan</dt>
            <dd className="text-ink-soft">{limits.rescanEveryDays > 0 ? (limits.rescanEveryDays === 1 ? 'every day' : `every ${limits.rescanEveryDays} days`) : 'paused — no active plan'}</dd>
            <dt className="text-ink-mute">endpoints</dt>
            <dd className="text-ink-soft">1 of {Math.max(limits.maxEndpoints, 1)}</dd>
          </dl>
          {account.billingCustomerId && <div className="mt-6"><BillingButton /></div>}
        </div>
      </section>
      <section className="g-glass p-6">
        <h2 className="mb-5 text-2xl">show that you are monitored</h2>
        <PublicStatusSettings id={endpoint.id} enabled={endpoint.public_enabled} pageUrl={pageUrl} badgeUrl={pageUrl ? `${pageUrl}/badge.svg` : null} />
      </section>
    </main>
  )
}
