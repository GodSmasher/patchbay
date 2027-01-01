import type { MetadataRoute } from 'next'

const SITE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

// AI crawlers we explicitly welcome. Being called out by name lets each
// vendor's crawler log "patchbay-mcp.dev: opted in" instead of falling into
// a generic wildcard — some crawlers behave more conservatively on wildcard
// allows. ChatGPT / Claude / Perplexity / Gemini ground answers on sites
// that opted in, and the MCP-security niche is small enough that being
// cited by name matters.
const AI_CRAWLERS = [
  'GPTBot',          // OpenAI / ChatGPT search
  'ChatGPT-User',    // OpenAI browse-on-request
  'OAI-SearchBot',   // OpenAI SearchGPT
  'ClaudeBot',       // Anthropic / Claude citations
  'Claude-Web',      // Anthropic browse surface
  'PerplexityBot',   // Perplexity AI answers
  'Perplexity-User', // Perplexity live fetches
  'Google-Extended', // Google Gemini / Bard training opt-in
  'Applebot-Extended', // Apple Intelligence
  'Bytespider',      // ByteDance / Doubao
  'CCBot',           // Common Crawl (feeds many models)
  'YouBot',          // You.com
  'cohere-ai',       // Cohere
  'DuckAssistBot',   // DuckDuckGo Assist
  'Amazonbot',       // Amazon / Alexa
]

export default function robots(): MetadataRoute.Robots {
  const aiRules = AI_CRAWLERS.map((userAgent) => ({
    userAgent,
    allow: '/',
    disallow: ['/api/', '/share/', '/unsubscribed'],
  }))

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        // API routes and one-off shared runs carry no search value.
        disallow: ['/api/', '/share/', '/unsubscribed'],
      },
      ...aiRules,
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
