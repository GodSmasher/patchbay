import type { Metadata } from 'next'
import Script from 'next/script'
import './globals.css'

const SITE_URL = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'
const TITLE = 'patchbay — open-source security scanner for MCP servers'
const DESCRIPTION =
  'Paste any public MCP endpoint and get a grade and the findings in 30 seconds. Free and MIT-licensed. Hosted monitoring rescans your servers and tells you when something changes.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    type: 'website',
    url: SITE_URL,
    title: TITLE,
    description: DESCRIPTION,
    siteName: 'patchbay',
    images: [{ url: '/opengraph-image', width: 1200, height: 630, alt: 'patchbay' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
    images: ['/opengraph-image'],
    creator: '@GodSmasher',
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // Umami Cloud, the same website id as the hosted monitor, so the public
  // site and the monitor show up in one dashboard and a visit can be
  // followed from the front page to sign-up. Cookieless; UTM parameters are
  // read from the URL. The website id is not secret.
  const umamiWebsiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID || 'f49ceef8-1492-4db4-907a-57d4bb6fceee'
  const umamiSrc = process.env.NEXT_PUBLIC_UMAMI_SRC || 'https://cloud.umami.is/script.js'
  return (
    <html lang="en">
      <body>
        {children}
        {umamiWebsiteId && (
          <Script data-website-id={umamiWebsiteId} src={umamiSrc} strategy="afterInteractive" />
        )}
      </body>
    </html>
  )
}
