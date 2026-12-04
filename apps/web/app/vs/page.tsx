import type { Metadata } from 'next'
import Link from 'next/link'
import { loadContentSection } from '@/lib/content'

export const metadata: Metadata = {
  title: 'patchbay vs the alternatives · MCP security tooling compared',
  description:
    'Honest comparisons between patchbay and other MCP security or inspection tools. What each one catches, what it misses, when you want which.',
  alternates: { canonical: '/vs' },
}

export const dynamic = 'force-static'

export default function VsIndex() {
  // In production, drafts stay hidden. In dev, they are reachable by
  // direct `/vs/<slug>` URL for review (the loader filters drafts out of
  // this index regardless, so the public page shape stays stable).
  const entries = loadContentSection('vs')

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'patchbay vs — MCP security tooling compared',
    itemListElement: entries.map((e, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: e.frontmatter.title,
      url: `https://patchbay-mcp.dev/vs/${e.slug}`,
    })),
  }

  return (
    <main className="min-h-screen bg-paper text-ink px-6 py-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="mx-auto max-w-3xl">
        <nav className="mb-10 text-sm text-ink-mute">
          <Link href="/scan" className="hover:text-ink">patchbay</Link>
          <span className="mx-2">/</span>
          <span className="text-ink-soft">vs</span>
        </nav>

        <h1 className="mb-3 text-3xl font-semibold text-ink">patchbay vs</h1>
        <p className="mb-10 text-ink-soft">
          Side by side with the other tools people look at when they want to know how safe an MCP server is.
          What each one checks for, what it leaves out, and which one to pick for what.
        </p>

        {entries.length === 0 && (
          <p className="text-ink-mute">Nothing published yet.</p>
        )}

        <ul className="space-y-8">
          {entries.map((e) => (
            <li key={e.slug}>
              <Link href={`/vs/${e.slug}`} className="group block">
                <div className="mb-1 flex items-baseline gap-3 text-sm text-ink-mute">
                  <time dateTime={e.frontmatter.date}>{e.frontmatter.date}</time>
                  {e.frontmatter.readingMinutes ? (
                    <>
                      <span>·</span>
                      <span>{e.frontmatter.readingMinutes} min read</span>
                    </>
                  ) : null}
                </div>
                <h3 className="text-xl font-medium text-ink group-hover:text-signal">{e.frontmatter.title}</h3>
                <p className="mt-2 text-ink-soft">{e.frontmatter.summary}</p>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </main>
  )
}
