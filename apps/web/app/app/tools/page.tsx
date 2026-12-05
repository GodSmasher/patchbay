import { PageTitle, Tools } from '@/components/hosted/views'
import { requireEndpoint } from '@/lib/hosted/require'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export default async function ToolsPage() {
  const d = await requireEndpoint()
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
      <PageTitle
        eyebrow={new URL(d.endpoint.url).host}
        title="tools"
        note="What an agent is told it can call, as of the last scan. A tool that is new or whose description or parameters changed since the scan before is marked."
      />
      <Tools d={d} />
    </main>
  )
}
