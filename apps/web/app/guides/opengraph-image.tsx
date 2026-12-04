import { ImageResponse } from 'next/og'

export const runtime = 'edge'
export const alt = 'patchbay guides — MCP security how-tos'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

/**
 * Section-level OG image for `/guides`. Covers the index and any guide
 * that does not ship its own per-slug image.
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
            Guides
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: 72, fontWeight: 600, letterSpacing: '-0.02em', lineHeight: 1.05 }}>
            <span>Lock down your</span>
            <span>MCP server.</span>
          </div>
          <div style={{ display: 'flex', fontSize: 26, color: '#4a4238', lineHeight: 1.4, maxWidth: 980 }}>
            OAuth 2.1, PKCE, scopes, token audience, tool-poisoning defenses — step by step for the things we scan.
          </div>
        </div>

        <div style={{ display: 'flex', fontSize: 20, color: '#8d8372', letterSpacing: '0.04em' }}>
          patchbay-mcp.dev/guides
        </div>
      </div>
    ),
    size,
  )
}
