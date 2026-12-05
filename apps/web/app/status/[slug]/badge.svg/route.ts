import { isCurrent, publicStatus } from '@/lib/hosted/public-status'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /status/:slug/badge.svg — "patchbay | A · Dec 3" for a README or a
 * website. Says "paused" when scans stopped or the last one is too old, and
 * "unknown" for an address that does not exist or was turned off, so a stale
 * grade is never shown as current.
 */

const GRADE_FILL: Record<string, string> = { A: '#2f9e6b', B: '#6d6cff', C: '#c98a1b', D: '#d9622b', F: '#c2392b' }

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c)
}

function badge(right: string, fill: string): string {
  const left = 'patchbay'
  const w = (s: string) => Math.round(s.length * 6.6) + 14
  const lw = w(left)
  const rw = w(right)
  const total = lw + rw
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${esc(`${left}: ${right}`)}">
<title>${esc(`${left}: ${right}`)}</title>
<clipPath id="r"><rect width="${total}" height="20" rx="4"/></clipPath>
<g clip-path="url(#r)"><rect width="${lw}" height="20" fill="#16161a"/><rect x="${lw}" width="${rw}" height="20" fill="${fill}"/></g>
<g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
<text x="${lw / 2}" y="14">${esc(left)}</text><text x="${lw + rw / 2}" y="14">${esc(right)}</text>
</g></svg>`
}

export async function GET(_request: Request, { params }: { params: { slug: string } }): Promise<Response> {
  const status = await publicStatus(params.slug)
  let svg: string
  if (!status) svg = badge('unknown', '#55555e')
  else if (!isCurrent(status)) svg = badge('paused', '#55555e')
  else {
    const date = status.scannedAt!.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
    svg = badge(`grade ${status.grade} · ${date}`, GRADE_FILL[status.grade!.charAt(0)] ?? '#55555e')
  }
  return new Response(svg, {
    status: 200,
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      // Short cache: a grade change or switching the page off should show within minutes.
      'cache-control': 'public, max-age=300, s-maxage=300',
      'x-content-type-options': 'nosniff',
    },
  })
}
