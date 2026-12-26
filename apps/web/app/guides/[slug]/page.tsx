import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { MDXRemote } from 'next-mdx-remote/rsc'
import { ContentLayout } from '@/components/content-layout'
import { mdxComponents } from '@/components/mdx-components'
import { loadContentEntry, loadContentSection } from '@/lib/content'

export function generateStaticParams() {
  return loadContentSection('guides').map((e) => ({ slug: e.slug }))
}

export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const params = await props.params;
  const entry = loadContentEntry('guides', params.slug, process.env.NODE_ENV !== 'production')
  if (!entry) return { title: 'Not found' }
  const url = entry.frontmatter.canonical ?? `/guides/${entry.slug}`
  return {
    title: `${entry.frontmatter.title} · patchbay guides`,
    description: entry.frontmatter.summary,
    alternates: { canonical: url },
    ...(entry.frontmatter.draft ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      title: entry.frontmatter.title,
      description: entry.frontmatter.summary,
      type: 'article',
      url,
      publishedTime: entry.frontmatter.date,
    },
  }
}

export default async function GuidePage(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  const entry = loadContentEntry('guides', params.slug, process.env.NODE_ENV !== 'production')
  if (!entry) notFound()

  return (
    <ContentLayout entry={entry}>
      <MDXRemote source={entry.body} components={mdxComponents} />
    </ContentLayout>
  )
}
