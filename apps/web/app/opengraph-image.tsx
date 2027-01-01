import { ImageResponse } from 'next/og'
import gradeStats from '../public/dashboard/grade-stats.json'

export const runtime = 'edge'
export const alt = 'patchbay — open-source security scanner for MCP servers'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

/**
 * Social share preview for patchbay-mcp.dev. The numbers come from the
 * latest full crawl (public/dashboard/grade-stats.json), so the card moves
 * with the leaderboard instead of going stale.
 */
export default function Image() {
  const n = (v: number) => v.toLocaleString('en-US')
  const crawled = n(gradeStats.cohortSize)
  const openWrites = n(gradeStats.authGap.heavyWriteNoAuth)
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 76px',
          backgroundColor: '#050506',
          backgroundImage:
            'radial-gradient(circle at 18% 30%, rgba(255,122,61,0.38), rgba(255,122,61,0) 42%), radial-gradient(circle at 62% 8%, rgba(92,99,255,0.42), rgba(92,99,255,0) 46%), radial-gradient(circle at 96% 78%, rgba(240,190,60,0.22), rgba(240,190,60,0) 34%)',
          color: '#f6f4f1',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ display: 'flex', width: 26, height: 26, borderRadius: 13, backgroundImage: 'linear-gradient(135deg, #ff7a3d, #5c63ff)' }} />
            <div style={{ display: 'flex', fontSize: 30, fontWeight: 600, letterSpacing: '-0.01em' }}>patchbay</div>
          </div>
          <div style={{ display: 'flex', fontSize: 19, color: '#ffb38a', letterSpacing: '0.14em', textTransform: 'uppercase' }}>
            MCP security audit
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: 92, fontWeight: 500, letterSpacing: '-0.035em', lineHeight: 0.98 }}>
            <span>audit your</span>
            <span>mcp server</span>
          </div>
          <div style={{ display: 'flex', fontSize: 27, color: '#c9c5bf', lineHeight: 1.35, maxWidth: 900 }}>
            Paste the endpoint, get a grade and the findings in 30 seconds. Free and open source. Hosted monitoring tells you when it changes.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 20 }}>
          <Stat value={crawled} label="public MCP servers crawled" />
          <Stat value={openWrites} label="expose heavy-write tools, no auth advertised" accent />
          <Stat value="30 s" label="to a grade, no sign-up" />
        </div>
      </div>
    ),
    size,
  )
}

function Stat({ value, label, accent }: { value: string; label: string; accent?: boolean }) {
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '18px 26px',
        borderRadius: 20,
        backgroundColor: 'rgba(16,16,20,0.82)',
        border: accent ? '1px solid rgba(255,138,85,0.6)' : '1px solid rgba(255,255,255,0.14)',
        width: 336,
      }}
    >
      <div style={{ display: 'flex', fontSize: 46, fontWeight: 500, letterSpacing: '-0.02em', color: accent ? '#ffb38a' : '#f6f4f1' }}>{value}</div>
      <div style={{ display: 'flex', fontSize: 17, color: '#a8a39c', lineHeight: 1.3 }}>{label}</div>
    </div>
  )
}
