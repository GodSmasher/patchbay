import type { Metadata } from 'next'
import Link from 'next/link'
import { loadContentSection } from '@/lib/content'

export const metadata: Metadata = {
  title: 'MCP security guides · patchbay',
  description:
    'Step-by-step guides for locking down an MCP server. OAuth 2.1 setup, PKCE, scope hygiene, token audience validation, tool-poisoning defenses — what to change, why, in what order.',
  alternates: { canonical: '/guides' },
}

export const dynamic = 'force-static'

export default function GuidesIndex() {
  const entries = loadContentSection('guides')

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'patchbay guides — MCP security how-tos',
    itemListElement: entries.map((e, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: e.frontmatter.title,
      url: `https://patchbay-mcp.dev/guides/${e.slug}`,
    })),
  }

  return (
    <main className="min-h-screen bg-paper text-ink px-6 py-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <div className="mx-auto max-w-3xl">
        <nav className="mb-10 text-sm text-ink-mute">
          <Link href="/scan" className="hover:text-ink">patchbay</Link>
          <span className="mx-2">/</span>
          <span className="text-ink-soft">guides</span>
        </nav>

        <h1 className="mb-3 text-3xl font-semibold text-ink">guides</h1>
        <p className="mb-10 text-ink-soft">
          Step by step for the things we scan for. Change the config, flip the flag, verify the fix.
        </p>

        {entries.length === 0 && (
          <p className="text-ink-mute">Nothing published yet.</p>
        )}

        <ul className="space-y-8">
          {entries.map((e) => (
            <li key={e.slug}>
              <Link href={`/guides/${e.slug}`} className="group block">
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
