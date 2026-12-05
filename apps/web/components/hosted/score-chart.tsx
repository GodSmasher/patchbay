/**
 * Score over time for one endpoint. One series, one axis (0–100), with the
 * grade thresholds as dashed reference lines. Each point carries a native
 * tooltip; the same numbers are in the table underneath for screen readers.
 */

export interface ChartPoint {
  at: Date
  score: number
  grade: string
}

const BANDS: [string, number][] = [['A', 85], ['B', 75], ['C', 60], ['D', 40]]
const W = 720
const H = 240
const L = 8
const R = 64
const T = 16
const B = 34

function fmt(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function ScoreChart({ points }: { points: ChartPoint[] }) {
  if (points.length < 2) return null
  const min = Math.max(0, Math.min(35, ...points.map((p) => p.score)) - 5)
  const x = (i: number) => L + (i / (points.length - 1)) * (W - L - R)
  const y = (s: number) => T + (1 - (s - min) / (100 - min)) * (H - T - B)
  const last = points[points.length - 1]!
  const first = points[0]!
  const dropped = last.score < points[points.length - 2]!.score
  const ticks = points.length <= 6 ? points.map((_, i) => i) : [0, Math.floor((points.length - 1) / 2), points.length - 1]

  return (
    <figure className="m-0">
      <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: 560, overflow: 'visible' }} role="img" aria-label={`Score from ${first.score} on ${fmt(first.at)} to ${last.score} on ${fmt(last.at)}`}>
        {BANDS.filter(([, v]) => v > min).map(([g, v]) => (
          <g key={g}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="rgba(255,255,255,.14)" strokeDasharray="3 5" />
            <text x={W - R + 10} y={y(v) + 4} fill="#a3a3ad" fontSize="11" fontFamily="ui-monospace,Menlo,monospace">{g} {v}</text>
          </g>
        ))}
        <polyline
          fill="none"
          stroke="#ffb38a"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points.map((p, i) => `${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ')}
        />
        {points.map((p, i) => {
          const isLast = i === points.length - 1
          return (
            <g key={i}>
              <circle cx={x(i)} cy={y(p.score)} r={isLast ? 6 : 4} fill={isLast && dropped ? '#ff6a2b' : isLast ? '#ffffff' : '#000000'} stroke={isLast ? '#000000' : '#ffb38a'} strokeWidth="2" />
              {/* generous hit area for the tooltip */}
              <circle cx={x(i)} cy={y(p.score)} r="14" fill="transparent">
                <title>{`${fmt(p.at)} · score ${p.score} · grade ${p.grade}`}</title>
              </circle>
            </g>
          )
        })}
        <text x={x(points.length - 1)} y={y(last.score) - 14} textAnchor="end" fill="#f4f4f6" fontSize="13" fontFamily="Inter,sans-serif">{last.score}</text>
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} fill="#a3a3ad" fontSize="11" fontFamily="ui-monospace,Menlo,monospace">
            {fmt(points[i]!.at)}
          </text>
        ))}
      </svg>
      </div>
      <details className="mt-3 text-xs text-ink-mute">
        <summary className="cursor-pointer hover:text-white">show as table</summary>
        <table className="mt-2 w-full max-w-sm border-collapse text-left">
          <thead><tr><th scope="col" className="py-1 font-normal">scan</th><th scope="col" className="py-1 font-normal">score</th><th scope="col" className="py-1 font-normal">grade</th></tr></thead>
          <tbody>
            {[...points].reverse().map((p, i) => (
              <tr key={i} className="border-t border-white/[.07] text-ink-soft"><td className="py-1">{fmt(p.at)}</td><td className="py-1 tabular-nums">{p.score}</td><td className="py-1">{p.grade}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
