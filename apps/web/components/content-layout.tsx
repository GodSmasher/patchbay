import type { ContentEntry } from '@/lib/content'
import Link from 'next/link'
import { SiteShell } from '@/components/site-shell'

const SITE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

const SECTION_LABEL: Record<ContentEntry['section'], string> = {
  blog: 'Blog',
  vs: 'Comparisons',
  guides: 'Guides',
}

/**
 * schema.org JSON-LD per content section.
 *
 * - blog   → Article + BreadcrumbList
 * - vs     → Article + mentions SoftwareApplication (patchbay + competitor)
 * - guides → HowTo when `steps` present, else Article; plus BreadcrumbList
 *
 * Author resolves from frontmatter: `patchbay` → Organization,
 * `sarah` → Person named Sarah Vogel. Add more Person entries here when
 * more named authors sign posts.
 */
function authorNode(author: ContentEntry['frontmatter']['author']) {
  if (author === 'sarah') {
    return { '@type': 'Person', name: 'Sarah Vogel', jobTitle: 'Founder, patchbay', url: SITE_URL }
  }
  return { '@type': 'Organization', name: 'patchbay', url: SITE_URL }
}

function breadcrumbNode(section: ContentEntry['section'], slug: string, title: string) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'patchbay', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: SECTION_LABEL[section], item: `${SITE_URL}/${section}` },
      { '@type': 'ListItem', position: 3, name: title, item: `${SITE_URL}/${section}/${slug}` },
    ],
  }
}

function schemaFor(entry: ContentEntry): object[] {
  const { section, slug, frontmatter: fm } = entry
  const url = fm.canonical ?? `${SITE_URL}/${section}/${slug}`
  const author = authorNode(fm.author)
  const publisher = { '@type': 'Organization', name: 'patchbay', url: SITE_URL }
  const base = {
    '@context': 'https://schema.org',
    headline: fm.title,
    description: fm.summary,
    datePublished: fm.date,
    author,
    publisher,
    url,
    mainEntityOfPage: url,
  }

  const breadcrumb = { '@context': 'https://schema.org', ...breadcrumbNode(section, slug, fm.title) }

  if (section === 'guides' && fm.steps && fm.steps.length > 0) {
    return [
      {
        ...base,
        '@type': 'HowTo',
        name: fm.title,
        step: fm.steps.map((text, i) => ({ '@type': 'HowToStep', position: i + 1, text })),
      },
      breadcrumb,
    ]
  }

  if (section === 'vs' && fm.competitor) {
    return [
      {
        ...base,
        '@type': 'Article',
        about: [
          { '@type': 'SoftwareApplication', name: 'patchbay', applicationCategory: 'SecurityApplication', url: SITE_URL },
          { '@type': 'SoftwareApplication', name: fm.competitor.name, url: fm.competitor.url },
        ],
      },
      breadcrumb,
    ]
  }

  return [
    { ...base, '@type': 'Article' },
    breadcrumb,
  ]
}

export function ContentLayout({ entry, children }: { entry: ContentEntry; children: React.ReactNode }) {
  const { section, slug, frontmatter: fm } = entry
  const canonical = fm.canonical ?? `${SITE_URL}/${section}/${slug}`
  const authorLabel = fm.author === 'sarah' ? 'Sarah Vogel' : 'patchbay'

  return (
    <SiteShell>
      <main className="mx-auto max-w-3xl px-5 pb-20 pt-10 sm:px-8">
        <nav className="mb-8 text-sm text-ink-mute">
        <Link href="/" className="hover:text-ink">patchbay</Link>
        <span className="mx-2">/</span>
        <Link href={`/${section}`} className="hover:text-ink">{SECTION_LABEL[section]}</Link>
        <span className="mx-2">/</span>
        <span className="text-ink-soft">{slug}</span>
      </nav>

      <article>
        <header className="mb-10">
          <p className="text-xs uppercase tracking-wider text-ink-mute">{SECTION_LABEL[section]}</p>
          <h1 className="mt-2 text-3xl font-semibold text-ink sm:text-4xl">{fm.title}</h1>
          <p className="mt-4 text-sm text-ink-mute">
            {new Date(fm.date).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
            {' · '}
            {authorLabel}
            {fm.readingMinutes ? ` · ${fm.readingMinutes} min read` : ''}
          </p>
        </header>

        <div className="max-w-none text-ink">
          {children}
        </div>
      </article>

      <link rel="canonical" href={canonical} />
      {schemaFor(entry).map((node, i) => (
        <script
          key={i}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(node) }}
        />
        ))}
      </main>
    </SiteShell>
  )
}
