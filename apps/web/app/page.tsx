import AuditLayout, { metadata as auditMetadata } from './audit/layout'
import AuditPage from './audit/page'
import type { Metadata } from 'next'

// patchbay-mcp.dev is the scanner. Until the 2027 launch the front page was
// the hackathon connector builder (now at /hackathon) and the scanner lived
// at /audit. /audit keeps working and points here as its canonical address;
// /audit/docs/... and every other deep link are unchanged.
export const metadata: Metadata = auditMetadata

export default function HomePage() {
  return (
    <AuditLayout>
      <AuditPage />
    </AuditLayout>
  )
}
