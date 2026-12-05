import { PrintButton } from '@/components/hosted/forms'
import { PageTitle, when } from '@/components/hosted/views'
import { requireEndpoint } from '@/lib/hosted/require'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const WRAP = 'mx-auto flex max-w-5xl flex-col gap-8 px-5 py-8 sm:px-8 lg:px-10 lg:py-10'

const SEV_INK: Record<string, string> = { critical: '#b42318', high: '#c2410c', medium: '#4338ca', low: '#475467', info: '#667085' }

/**
 * The latest scan as a document to hand on: to a security team, a customer,
 * an auditor. Dark-on-white so it prints; the browser's print dialog saves
 * it as a PDF. Only the paper is printed — the sidebar and this page's own
 * controls are hidden in print.
 */
export default async function ReportPage() {
  const d = await requireEndpoint()
  const { endpoint, latestOk, findings, tools, clean, sevCount, okScans, limits } = d
  const host = new URL(endpoint.url).host
  const cell = 'border-b border-[#e4e7ec] px-3 py-2 align-top'

  return (
    <main className={WRAP}>
      <style>{`
        @media print {
          html, body, .glow { background: #fff !important; }
          .no-print, aside, header, footer { display: none !important; }
          .paper { border: 0 !important; border-radius: 0 !important; padding: 0 !important; box-shadow: none !important; }
          main { padding: 0 !important; max-width: none !important; }
          .glow { display: block !important; }
          .avoid-break { break-inside: avoid; }
        }
        @page { margin: 16mm; }
        .paper h1, .paper h2 { color: #101828; }
      `}</style>

      <div className="no-print flex flex-wrap items-end justify-between gap-4">
        <PageTitle eyebrow={host} title="report" note="The latest scan as a document you can hand to your security team or a customer." />
        {latestOk && <PrintButton />}
      </div>

      {!latestOk ? (
        <p className="text-sm text-ink-soft">There is no successful scan yet. The report appears after the first one.</p>
      ) : (
        <article className="paper rounded-[18px] border border-white/10 bg-white p-8 text-[13px] leading-relaxed text-[#344054] sm:p-12" style={{ colorScheme: 'light' }}>
          {/* A div, not <header>: the print rule above hides the app's header elements. */}
          <div className="flex flex-wrap items-start justify-between gap-6 border-b border-[#e4e7ec] pb-6">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-[.14em] text-[#667085]">MCP server security report</p>
              <h1 className="mt-2 break-words text-[34px] leading-tight">{host}</h1>
              <p className="mt-1 break-all font-mono text-[11px] text-[#667085]">{endpoint.url}</p>
              <p className="mt-3 text-[12px] text-[#475467]">
                Scanned {when(latestOk.scanned_at)} · {endpoint.auth_token_enc ? 'with credentials' : 'without credentials'} · rescanned{' '}
                {limits.rescanEveryDays === 1 ? 'daily' : limits.rescanEveryDays > 0 ? `every ${limits.rescanEveryDays} days` : 'on request'}
              </p>
            </div>
            <div className="flex-none text-right">
              <p className="font-display text-[64px] font-light leading-none text-[#101828]">{latestOk.grade}</p>
              <p className="mt-1 text-[12px] text-[#475467]">score {latestOk.score} / 100</p>
            </div>
          </div>

          <section className="avoid-break mt-6">
            <h2 className="text-[20px]">summary</h2>
            <p className="mt-2">
              {findings.length === 0
                ? 'No check raised a finding on this scan.'
                : `${findings.length} open finding${findings.length === 1 ? '' : 's'}: ${sevCount.map((x) => `${x.n} ${x.sev}`).join(', ')}.`}{' '}
              {clean.length} of {clean.length + new Set(findings.map((f) => f.id)).size} checks found nothing. The server offers {tools.length} tool{tools.length === 1 ? '' : 's'} to agents.
            </p>
          </section>

          {findings.length > 0 && (
            <section className="mt-8">
              <h2 className="text-[20px]">open findings</h2>
              {findings.map((f, i) => (
                <div key={`${f.id}-${i}`} className="avoid-break mt-4 border-t border-[#e4e7ec] pt-4">
                  <p className="flex flex-wrap items-baseline justify-between gap-3">
                    <span className="font-semibold text-[#101828]">{f.title}</span>
                    <span className="font-mono text-[11px]" style={{ color: SEV_INK[f.severity] }}>{f.id} · {f.severity.toUpperCase()}</span>
                  </p>
                  {f.evidence && <p className="mt-2"><span className="text-[#667085]">Observed: </span><span className="whitespace-pre-wrap break-words">{f.evidence}</span></p>}
                  {(f.remediation || f.fix) && <p className="mt-1.5"><span className="text-[#667085]">Fix: </span><span className="whitespace-pre-wrap">{f.remediation || f.fix}</span></p>}
                  <p className="mt-1.5 break-all font-mono text-[11px] text-[#667085]">{f.docsUrl}</p>
                </div>
              ))}
            </section>
          )}

          {tools.length > 0 && (
            <section className="mt-8">
              <h2 className="text-[20px]">tools offered to agents</h2>
              <table className="mt-3 w-full border-collapse text-left">
                <thead>
                  <tr className="text-[11px] text-[#667085]">
                    <th className={`${cell} font-normal`}>tool</th>
                    <th className={`${cell} font-normal`}>description</th>
                    <th className={`${cell} font-normal`}>parameters</th>
                  </tr>
                </thead>
                <tbody>
                  {tools.map((t) => (
                    <tr key={t.name} className="avoid-break">
                      <td className={`${cell} break-all font-mono text-[11px] text-[#101828]`}>{t.name}</td>
                      <td className={cell}>{t.description || '—'}</td>
                      <td className={`${cell} font-mono text-[11px]`}>
                        {(t.params ?? t.required.map((name) => ({ name, type: '' }))).map((p) => `${p.name}${t.required.includes(p.name) ? '*' : ''}`).join(', ') || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[11px] text-[#667085]">* required</p>
            </section>
          )}

          <section className="avoid-break mt-8">
            <h2 className="text-[20px]">checks that found nothing</h2>
            <p className="mt-2 font-mono text-[11px] leading-relaxed text-[#475467]">{clean.map((c) => c.id).join(' · ')}</p>
          </section>

          {okScans.length > 1 && (
            <section className="avoid-break mt-8">
              <h2 className="text-[20px]">history</h2>
              <table className="mt-3 w-full max-w-md border-collapse text-left">
                <tbody>
                  {[...okScans].reverse().slice(0, 12).map((s) => (
                    <tr key={s.id}>
                      <td className={`${cell} font-mono text-[11px]`}>{when(s.scanned_at)}</td>
                      <td className={`${cell} text-[#101828]`}>{s.grade}</td>
                      <td className={`${cell} tabular-nums`}>{s.score}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <p className="mt-10 border-t border-[#e4e7ec] pt-4 text-[11px] text-[#667085]">
            Produced by patchbay (patchbay-mcp.dev). The scan reads the server&apos;s metadata and tool list from outside and never calls a tool. It reports what could be seen on that date; it is not a penetration test, a certificate or a guarantee.
          </p>
        </article>
      )}
    </main>
  )
}
