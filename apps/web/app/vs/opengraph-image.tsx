import { ImageResponse } from 'next/og'

export const runtime = 'edge'
export const alt = 'patchbay vs — MCP security tooling compared'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

/**
 * Section-level OG image for `/vs`. Per-slug images come later — this
 * covers the index and any comparison that does not ship its own.
 */
export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '72px 80px',
          backgroundColor: '#faf7f2',
          color: '#15110c',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 32, fontWeight: 600, letterSpacing: '-0.01em' }}>patchbay</div>
          <div style={{ fontSize: 20, color: '#766d5e', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
            Comparisons
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: 72, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.05 }}>
            <span>patchbay vs</span>
            <span>the other MCP tools.</span>
          </div>
          <div style={{ display: 'flex', fontSize: 26, color: '#4a4238', lineHeight: 1.4, maxWidth: 980 }}>
            What each one catches, what it leaves out, when to pick which.
          </div>
        </div>

        <div style={{ display: 'flex', fontSize: 20, color: '#8d8372', letterSpacing: '0.04em' }}>
          patchbay-mcp.dev/vs
        </div>
      </div>
    ),
    size,
  )
}
