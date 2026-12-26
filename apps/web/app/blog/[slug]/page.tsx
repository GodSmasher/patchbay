import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { MDXRemote } from 'next-mdx-remote/rsc'
import { SubscribeBox } from '@/components/subscribe-box'
import { ContentLayout } from '@/components/content-layout'
import { mdxComponents } from '@/components/mdx-components'
import { loadContentEntry, loadContentSection } from '@/lib/content'
import { getPost, POSTS } from '../_data'
import { Auth004RetirementStory } from './posts/auth-004-retirement-story'
import { WhyYourMcpServerGotAnFDcrOpenRedirect } from './posts/why-your-mcp-server-got-an-f-dcr-open-redirect'
import { FourOauthChecksMcpAuthorizationEndpoint } from './posts/four-oauth-checks-mcp-authorization-endpoint'
import { McpPoisoning003ToolCallReturnContent } from './posts/mcp-poisoning-003-tool-call-return-content'
import { Sec001CommandInjection } from './posts/sec-001-command-injection'
import { McpToolChangesBreakingAdditiveSemanticDrift } from './posts/mcp-tool-changes-breaking-additive-semantic-drift'
import { McpToolPoisoningHiddenCharactersDescriptions } from './posts/mcp-tool-poisoning-hidden-characters-descriptions'
import { McpTokenMissingAudienceClaimBug } from './posts/mcp-token-missing-audience-claim-bug'
import { McpServerTransportSecurityHeaders } from './posts/mcp-server-transport-security-headers'
import { McpOauthIssParameterMixUpMitigation } from './posts/mcp-oauth-iss-parameter-mix-up-mitigation'
import { McpOauthScopeHygieneThreeMistakes } from './posts/mcp-oauth-scope-hygiene-three-mistakes'
import { McpTransportSecurityOneWeekLater } from './posts/mcp-transport-security-one-week-later'
import { McpDynamicClientRegistrationMissing } from './posts/mcp-dynamic-client-registration-missing'
import { McpOauthLoginHangsLoopbackRedirect } from './posts/mcp-oauth-login-hangs-loopback-redirect'
import { McpServerToolsListWithoutAuthentication } from './posts/mcp-server-tools-list-without-authentication'
import { McpPkceMissingFromOauthMetadata } from './posts/mcp-pkce-missing-from-oauth-metadata'
import { McpTokenAudienceValidation } from './posts/mcp-token-audience-validation'
import { McpToolsChangeAfterApproval } from './posts/mcp-tools-change-after-approval'
import { StateOfMcpAuthNov2026 } from './posts/state-of-mcp-auth-nov-2026'
import { TwoNewChecksTwoCveClassesElevenLiveHits } from './posts/two-new-checks-two-cve-classes-eleven-live-hits'
import { DepthPassWeek48 } from './posts/depth-pass-week-48'
import { StateOfMcpSecurityNovember2026 } from './posts/state-of-mcp-security-november-2026'
import { Headers001DepthUpgrade } from './posts/headers-001-depth-upgrade'
import { UnauthWriteToolsBreakdown } from './posts/unauth-write-tools-breakdown'
import type { JSX } from 'react'

export function generateStaticParams() {
  const tsxSlugs = POSTS.map((p) => p.slug)
  const mdxSlugs = loadContentSection('blog').map((e) => e.slug)
  // MDX wins over a TSX slug of the same name (see the lookup in BlogPost).
  const all = new Set<string>([...mdxSlugs, ...tsxSlugs])
  return [...all].map((slug) => ({ slug }))
}

export async function generateMetadata(props: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const params = await props.params;
  const mdx = loadContentEntry('blog', params.slug, process.env.NODE_ENV !== 'production')
  if (mdx) {
    const url = mdx.frontmatter.canonical ?? `/blog/${mdx.slug}`
    return {
      title: `${mdx.frontmatter.title} · patchbay`,
      description: mdx.frontmatter.summary,
      alternates: { canonical: url },
      ...(mdx.frontmatter.draft ? { robots: { index: false, follow: false } } : {}),
      openGraph: {
        title: mdx.frontmatter.title,
        description: mdx.frontmatter.summary,
        type: 'article',
        url,
        publishedTime: mdx.frontmatter.date,
      },
    }
  }
  const post = getPost(params.slug)
  if (!post) return { title: 'Not found' }
  return {
    title: `${post.title} · patchbay`,
    description: post.summary,
    alternates: { canonical: `/blog/${post.slug}` },
    // Drafts are reachable by direct link for review but must not be indexed.
    ...(post.draft ? { robots: { index: false, follow: false } } : {}),
    openGraph: {
      title: post.title,
      description: post.summary,
      type: 'article',
      url: `/blog/${post.slug}`,
      publishedTime: post.date,
    },
  }
}

const BODIES: Record<string, () => JSX.Element> = {
  'unauth-write-tools-breakdown': UnauthWriteToolsBreakdown,
  'headers-001-depth-upgrade': Headers001DepthUpgrade,
  'state-of-mcp-security-november-2026': StateOfMcpSecurityNovember2026,
  'why-your-mcp-server-got-an-f-dcr-open-redirect': WhyYourMcpServerGotAnFDcrOpenRedirect,
  'two-new-checks-two-cve-classes-eleven-live-hits': TwoNewChecksTwoCveClassesElevenLiveHits,
  'depth-pass-week-48': DepthPassWeek48,
  'auth-004-retirement-story': Auth004RetirementStory,
  'mcp-poisoning-003-tool-call-return-content': McpPoisoning003ToolCallReturnContent,
  'sec-001-command-injection': Sec001CommandInjection,
  'mcp-transport-security-one-week-later': McpTransportSecurityOneWeekLater,
  'mcp-oauth-scope-hygiene-three-mistakes': McpOauthScopeHygieneThreeMistakes,
  'mcp-oauth-iss-parameter-mix-up-mitigation': McpOauthIssParameterMixUpMitigation,
  'mcp-server-transport-security-headers': McpServerTransportSecurityHeaders,
  'mcp-token-missing-audience-claim-bug': McpTokenMissingAudienceClaimBug,
  'mcp-tool-poisoning-hidden-characters-descriptions': McpToolPoisoningHiddenCharactersDescriptions,
  'mcp-tool-changes-breaking-additive-semantic-drift': McpToolChangesBreakingAdditiveSemanticDrift,
  'four-oauth-checks-mcp-authorization-endpoint': FourOauthChecksMcpAuthorizationEndpoint,
  'mcp-server-tools-list-without-authentication': McpServerToolsListWithoutAuthentication,
  'mcp-pkce-missing-from-oauth-metadata': McpPkceMissingFromOauthMetadata,
  'mcp-tools-change-after-approval': McpToolsChangeAfterApproval,
  'mcp-dynamic-client-registration-missing': McpDynamicClientRegistrationMissing,
  'mcp-token-audience-validation': McpTokenAudienceValidation,
  'mcp-oauth-login-hangs-loopback-redirect': McpOauthLoginHangsLoopbackRedirect,
  'state-of-mcp-auth-nov-2026': StateOfMcpAuthNov2026,
}

export default async function BlogPost(props: { params: Promise<{ slug: string }> }) {
  const params = await props.params;
  // MDX wins when both exist for the same slug — it's the future shape
  // for blog posts and lets a migration land post-by-post.
  const mdx = loadContentEntry('blog', params.slug, process.env.NODE_ENV !== 'production')
  if (mdx) {
    return (
      <ContentLayout entry={mdx}>
        <MDXRemote source={mdx.body} components={mdxComponents} />
        <SubscribeBox page={`/blog/${mdx.slug}`} />
      </ContentLayout>
    )
  }

  const post = getPost(params.slug)
  if (!post) notFound()
  const Body = BODIES[post.slug]
  if (!Body) notFound()

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: post.summary,
    datePublished: post.date,
    url: `https://patchbay-mcp.dev/blog/${post.slug}`,
    mainEntityOfPage: `https://patchbay-mcp.dev/blog/${post.slug}`,
    author: { '@type': 'Person', name: 'Sarah Vogel', url: 'https://github.com/GodSmasher' },
    publisher: { '@type': 'Organization', name: 'patchbay', url: 'https://patchbay-mcp.dev/scan' },
  }

  return (
    <main className="min-h-screen bg-paper text-ink px-6 py-16">
      {!post.draft && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      )}
      <div className="mx-auto max-w-3xl">
        <nav className="mb-10 text-sm text-ink-mute">
          <Link href="/scan" className="hover:text-ink">patchbay</Link>
          <span className="mx-2">/</span>
          <Link href="/blog" className="hover:text-ink">blog</Link>
        </nav>

        {post.draft && (
          <div className="mb-6 rounded border border-warn/30 bg-warn-soft px-4 py-2 text-sm text-warn">
            Draft. Not linked from the index in production.
          </div>
        )}

        <div className="flex items-baseline gap-3 text-sm text-ink-mute mb-2">
          <time dateTime={post.date}>{post.date}</time>
          <span>·</span>
          <span>{post.readingMinutes} min read</span>
        </div>
        <h1 className="text-3xl font-semibold text-ink mb-8">{post.title}</h1>

        <article className="max-w-none text-ink-soft leading-relaxed space-y-4">
          <Body />
        </article>

        <SubscribeBox page={`/blog/${post.slug}`} />
      </div>
    </main>
  )
}
