import type { Metadata } from 'next'

// The connector-builder page from the Nebius hackathon. It was the site's
// front page until the 2027 launch and is kept here, unlinked, for reference.
export const metadata: Metadata = {
  title: 'patchbay connector builder (hackathon archive)',
  robots: { index: false, follow: false },
}

export default function HackathonLayout({ children }: { children: React.ReactNode }) {
  return children
}
