import { History, PageTitle, ScanLog } from '@/components/hosted/views'
import { requireEndpoint } from '@/lib/hosted/require'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function HistoryPage() {
  const d = await requireEndpoint()
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
      <PageTitle eyebrow={new URL(d.endpoint.url).host} title="history" note="Every scan we ran, and what it found compared to the one before." />
      <History d={d} />
      <ScanLog d={d} />
    </main>
  )
}
