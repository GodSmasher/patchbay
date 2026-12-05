import Link from 'next/link'
import { ALL_CHECKS } from '@patchbay-nebius/audit-core'
import { GlowShape, SEV_CLASS } from '@/components/glow'
import { AddEndpointForm, CopyButton, PlanChooser, ReportFinding } from '@/components/hosted/forms'
import { ScoreChart } from '@/components/hosted/score-chart'
import { billingConfigured } from '@/lib/hosted/billing'
import type { Dashboard, EndpointDashboard } from '@/lib/hosted/dashboard'
import { hasChanges, type ScanDiff, type ToolChange } from '@/lib/hosted/diff'
import { fixPrompt } from '@/lib/hosted/fix-prompt'
import type { ScanRow } from '@/lib/hosted/scan'

/**
 * The building blocks of the hosted dashboard. Server components: each one
 * takes the loaded Dashboard and renders one part of it, so the pages under
 * /app only decide what goes where.
 */

export function when(d: Date): string {
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false }) + ' UTC'
}

const CHANGE_STYLE: Record<ToolChange['kind'], string> = {
  breaking: 'g-sev g-sev-critical',
  drift: 'g-sev g-sev-high',
  additive: 'g-sev g-sev-medium',
}

function changeText(c: ToolChange): string {
  switch (c.what) {
    case 'removed': return 'The tool is gone. Agents that call it now fail.'
    case 'required-added': return `New required parameter: ${c.detail}. Agents calling it the old way now fail.`
    case 'required-removed': return `No longer required: ${c.detail}.`
    case 'added': return 'A new tool.'
    case 'description': return 'The description changed since the last scan.'
  }
}

const VERIFIED: Record<string, string> = {
  'runtime-verified': 'observed on the live server',
  'source-confirmed': 'read directly from what the server publishes',
  'potential-fp': 'pattern match — worth a human look',
}

const TRIGGER: Record<string, string> = { first: 'first scan', schedule: 'scheduled', manual: 'manual' }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** One line for the scan log: what this scan found compared to the one before. */
function outcome(s: ScanRow): string {
  if (!s.ok) return s.error ?? 'failed'
  const d: ScanDiff | null = s.diff
  if (!d) return s.trigger === 'first' ? 'baseline recorded' : 'recorded'
  if (!hasChanges(d)) return 'no change'
  const parts: string[] = []
  if (d.newFindings.length) parts.push(plural(d.newFindings.length, 'new finding'))
  if (d.resolvedFindings.length) parts.push(`${d.resolvedFindings.length} fixed`)
  if (d.toolChanges.length) parts.push(plural(d.toolChanges.length, 'tool change'))
  if (!parts.length) parts.push(`score ${d.scoreBefore} → ${d.scoreAfter}`)
  return parts.join(' · ')
}

export function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="g-glass rounded-[18px] p-5">
      <p className="text-xs text-ink-mute">{label}</p>
      <p className="font-display mt-2 text-[40px] font-light leading-none tabular-nums">{value}</p>
      <p className="mt-2 text-xs text-ink-soft">{note}</p>
    </div>
  )
}

export function PageTitle({ eyebrow, title, note }: { eyebrow?: string; title: string; note?: string }) {
  return (
    <header>
      {eyebrow && <p className="g-eyebrow">{eyebrow}</p>}
      <h1 className="mt-3 text-[clamp(36px,5vw,56px)] leading-[.95]">{title}</h1>
      {note && <p className="mt-3 max-w-xl text-sm leading-relaxed text-ink-soft">{note}</p>}
    </header>
  )
}

export function Onboarding({ d }: { d: Dashboard }) {
  const { endpoint, diff, limits, privateAuth, account } = d
  return (
    <>
        {/* 1 · no plan yet */}
        {limits.maxEndpoints === 0 && (
          <section className="grid gap-10 lg:grid-cols-[5fr_7fr] lg:items-start">
            <div>
              <p className="g-eyebrow">{endpoint ? 'your plan ended' : 'step 1 of 2'}</p>
              <h1 className="mt-5 text-[clamp(48px,7vw,84px)] leading-[.92]">{endpoint ? 'pick up where you stopped' : 'choose how you pay'}</h1>
              <p className="mt-6 max-w-md text-[15px] leading-relaxed text-ink-soft">
                {endpoint
                  ? 'Your endpoint and its history are still here. Rescans and alerts start again as soon as a plan is active.'
                  : 'Single watches one MCP server: a rescan every week, the diff against last week, the history, and an email when something gets worse.'}
              </p>
            </div>
            <PlanChooser founding={account.founding} billingLive={billingConfigured()} />
          </section>
        )}

        {/* 2 · plan, no endpoint */}
        {limits.maxEndpoints > 0 && !endpoint && (
          <section className="relative grid gap-10 lg:grid-cols-[6fr_6fr] lg:items-center">
            <div>
              <p className="g-eyebrow">last step</p>
              <h1 className="mt-5 text-[clamp(48px,7vw,84px)] leading-[.92]">which server should we watch?</h1>
              <p className="mt-6 max-w-md text-[15px] leading-relaxed text-ink-soft">
                We scan it now, then every {limits.rescanEveryDays === 1 ? 'day' : `${limits.rescanEveryDays} days`}. The scan reads metadata and the tool list; it never calls a tool.
              </p>
            </div>
            <div className="g-glass bg-[rgba(10,10,13,.78)] p-7"><AddEndpointForm privateAuth={privateAuth} /></div>
          </section>
        )}
    </>
  )
}

export function Hero({ d }: { d: EndpointDashboard }) {
  const { endpoint, latestOk, latest, diff, nextScan, limits, tools } = d
  return (
    <>
            <section className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-center">
              <div className="min-w-0">
                <p className="g-eyebrow">
                  {latest ? `scanned ${when(latest.scanned_at)}` : 'not scanned yet'}
                  {nextScan && limits.maxEndpoints > 0 ? ` · next ${when(nextScan)}` : ''}
                </p>
                <h1 className="mt-5 break-words text-[clamp(40px,6vw,72px)] leading-[.95]">{new URL(endpoint.url).host}</h1>
                <p className="mt-4 break-all font-mono text-xs text-ink-mute">
                  {endpoint.url} · {latestOk?.tools?.length ?? 0} tools · {endpoint.auth_token_enc ? 'scanned with your token' : 'scanned without credentials'}
                </p>
                {latest && !latest.ok && (
                  <p role="status" className="g-glass g-tint-o mt-6 rounded-2xl px-5 py-4 text-sm">
                    <span className="g-sev g-sev-critical mr-3">last scan failed</span>
                    {latest.error ?? 'unknown error'}. {latestOk ? 'Showing the last successful scan.' : ''}
                  </p>
                )}
                {diff?.worse && (
                  <div className="g-glass g-tint-o mt-6 rounded-2xl px-5 py-4 text-sm">
                    <p><span className="g-sev g-sev-critical mr-3">worse than last scan</span>{latestOk?.alerted ? 'We emailed you.' : ''}</p>
                    <ul className="mt-3 list-disc space-y-1 pl-5 text-ink-soft">
                      {diff.reasons.map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </div>
                )}
              </div>
              {latestOk && (
                <div className="relative flex h-[300px] flex-col items-center justify-center">
                  <GlowShape className="inset-x-0 top-2 mx-auto h-[280px] w-[280px]" />
                  <span className="font-display relative z-10 text-[150px] font-light leading-[.85]">{latestOk.grade}</span>
                  <span className="relative z-10 text-sm text-ink-soft">
                    score <b className="font-semibold tabular-nums text-white">{latestOk.score}</b> / 100
                    {diff && diff.scoreAfter !== diff.scoreBefore && (
                      <span className={`ml-2 font-mono text-xs ${diff.scoreAfter < diff.scoreBefore ? 'text-[#ffb38a]' : 'text-[#c3c8ff]'}`}>
                        {diff.scoreAfter > diff.scoreBefore ? '+' : '−'}{Math.abs(diff.scoreAfter - diff.scoreBefore)}
                      </span>
                    )}
                  </span>
                </div>
              )}
            </section>
    </>
  )
}

export function Stats({ d }: { d: Dashboard }) {
  const { latestOk, diff, nextScan, limits, findings, tools, clean, sevCount, scans } = d
  return (
    <>
            {latestOk && (
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat
                  label="open findings"
                  value={String(findings.length)}
                  note={sevCount.length ? sevCount.map((x) => `${x.n} ${x.sev}`).join(' · ') : 'nothing to fix'}
                />
                <Stat label="checks with no finding" value={`${clean.length}/${ALL_CHECKS.length}`} note="every check runs on every scan" />
                <Stat label="tools exposed" value={String(tools.length)} note={diff?.toolChanges.length ? `${plural(diff.toolChanges.length, 'change')} since last scan` : 'unchanged since last scan'} />
                <Stat label="scans on record" value={String(scans.length)} note={nextScan && limits.maxEndpoints > 0 ? `next ${when(nextScan)}` : 'rescans paused'} />
              </section>
            )}
    </>
  )
}

export function History({ d }: { d: Dashboard }) {
  const { okScans, scans } = d
  return (
    <>
            {okScans.length >= 2 && (
              <section className="g-glass p-6 sm:p-7">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="text-2xl">score history</h2>
                  <span className="text-xs text-ink-mute">last {okScans.length} scans · grade thresholds dashed</span>
                </div>
                <div className="mt-4">
                  <ScoreChart points={okScans.map((s) => ({ at: s.scanned_at, score: s.score ?? 0, grade: s.grade ?? '' }))} />
                </div>
              </section>
            )}
    </>
  )
}

export function WhatChanged({ d }: { d: Dashboard }) {
  const { diff, findings, tools } = d
  return (
    <>
                <div className="flex flex-col gap-3">
                <h2 className="text-[clamp(30px,4vw,40px)] leading-none">what changed</h2>
                {!diff && <p className="text-sm text-ink-soft">This is the first scan. From the next one on, you see here what moved.</p>}
                {diff && !hasChanges(diff) && <p className="text-sm text-ink-soft">Nothing. Same findings, same tools as the scan before.</p>}
                {diff?.newChecks && diff.newChecks.length > 0 && (
                  <div className="g-glass g-tint-b rounded-[18px] p-5">
                    <p className="text-sm text-ink">
                      {plural(diff.newChecks.length, 'new check')} ran for the first time on this scan.
                    </p>
                    <p className="mt-1.5 break-words font-mono text-xs text-ink-soft">{diff.newChecks.join(' · ')}</p>
                    <p className="mt-2 text-xs text-ink-mute">The scanner gained {diff.newChecks.length === 1 ? 'it' : 'them'} since your last scan. A finding marked “new check” was probably there before; we could not see it until now.</p>
                  </div>
                )}
                {diff?.toolChanges.map((c, i) => (
                  <div key={`t${i}`} className="g-glass flex flex-col gap-3 rounded-[18px] p-5">
                    <div className="flex items-center justify-between gap-3">
                      <span className="break-all font-mono text-[13px]">{c.tool}</span>
                      <span className={CHANGE_STYLE[c.kind]}>{c.kind}</span>
                    </div>
                    <p className="text-sm text-ink-soft">{changeText(c)}</p>
                    {c.what === 'description' && (
                      <div className="rounded-xl border border-white/[.07] bg-[#0a0a0d] p-3 font-mono text-xs leading-relaxed">
                        <p className="text-[#ffb38a]">− {c.before}</p>
                        <p className="text-[#c3c8ff]">+ {c.after}</p>
                      </div>
                    )}
                  </div>
                ))}
                {diff?.newFindings.map((f, i) => (
                  <Link key={`n${f.id}-${i}`} href={f.docsUrl} className="g-glass g-tint-o flex items-center justify-between gap-3 rounded-[18px] p-5 hover:border-white/20">
                    <span className="min-w-0"><span className="font-mono text-[13px]">{f.id}</span><span className="mt-1 block text-sm text-ink-soft">{f.title}</span></span>
                    <span className="flex flex-none items-center gap-2"><span className="g-sev g-sev-medium">new</span><span className={SEV_CLASS[f.severity]}>{f.severity}</span></span>
                  </Link>
                ))}
                {diff?.resolvedFindings.map((f, i) => (
                  <div key={`r${f.id}-${i}`} className="g-glass g-tint-b flex items-center justify-between gap-3 rounded-[18px] p-5">
                    <span className="min-w-0"><span className="font-mono text-[13px]">{f.id}</span><span className="mt-1 block text-sm text-ink-soft">{f.title}</span></span>
                    <span className="g-sev g-sev-low flex-none">fixed</span>
                  </div>
                ))}
                </div>
    </>
  )
}

export function Findings({ d }: { d: EndpointDashboard }) {
  const { latestOk, newIds, findings, clean, endpoint, diff, reported } = d
  const fromNewCheck = new Set(diff?.newChecks ?? [])
  return (
    <>
                <div>
                  {latestOk && findings.length === 0 && <p className="mt-3 text-sm text-ink-soft">None. Nothing to fix from what we can see.</p>}
                  <div className="mt-4 flex flex-col gap-3">
                    {findings.map((f, i) => (
                      <details key={`${f.id}-${i}`} className="g-glass group rounded-[18px] open:border-white/20" open={i === 0}>
                        <summary className="flex cursor-pointer list-none items-start justify-between gap-4 p-5 [&::-webkit-details-marker]:hidden">
                          <span className="min-w-0">
                            <span className="font-mono text-xs text-ink-mute">{f.id}</span>
                            <span className="mt-1 block text-[15px] leading-snug text-ink">{f.title}</span>
                          </span>
                          <span className="flex flex-none items-center gap-2 pt-0.5">
                            {reported.has(f.id) && <span className="g-sev g-sev-info">reported</span>}
                            {newIds.has(f.id) && <span className="g-sev g-sev-medium">{fromNewCheck.has(f.id) ? 'new check' : 'new'}</span>}
                            <span className={SEV_CLASS[f.severity]}>{f.severity}</span>
                            <span aria-hidden="true" className="text-ink-mute transition-transform group-open:rotate-45">+</span>
                          </span>
                        </summary>
                        <div className="flex flex-col gap-4 border-t border-white/[.07] px-5 pb-5 pt-4 text-sm leading-relaxed">
                          {f.evidence && (
                            <div>
                              <p className="text-xs text-ink-mute">what we saw</p>
                              <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs text-ink-soft">{f.evidence}</p>
                            </div>
                          )}
                          {(f.remediation || f.fix) && (
                            <div>
                              <p className="text-xs text-ink-mute">how to fix it</p>
                              <p className="mt-1 whitespace-pre-wrap text-ink-soft">{f.remediation || f.fix}</p>
                            </div>
                          )}
                          {f.reproductionSteps && (
                            <div>
                              <p className="text-xs text-ink-mute">check it yourself</p>
                              <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs text-ink-soft">{f.reproductionSteps}</p>
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                            <CopyButton text={fixPrompt(f, endpoint.url)} label="copy fix prompt for your coding agent" />
                            <ReportFinding findingId={f.id} status={reported.get(f.id)?.status} />
                          </div>
                          <p className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-mute">
                            <span>{f.verification ? VERIFIED[f.verification] ?? f.verification : ''}</span>
                            <Link href={f.docsUrl} target="_blank" rel="noopener" className="text-[#ffb38a] hover:text-white">full reference for {f.id}</Link>
                          </p>
                        </div>
                      </details>
                    ))}
                  </div>
                  {latestOk && (
                    <details className="mt-3 rounded-[18px] border border-white/[.08] px-5 py-4 text-sm">
                      <summary className="cursor-pointer text-ink-soft hover:text-white">{clean.length} checks found nothing</summary>
                      <ul className="mt-4 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
                        {clean.map((c) => (
                          <li key={c.id} className="flex min-w-0 gap-2 text-xs">
                            <span className="flex-none font-mono text-ink-mute">{c.id}</span>
                            <span className="truncate text-ink-soft" title={c.title}>{c.title}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-4 text-xs text-ink-mute">No finding means we saw nothing wrong from the outside. It is not a guarantee.</p>
                    </details>
                  )}
                </div>
    </>
  )
}

export function Tools({ d }: { d: EndpointDashboard }) {
  const { endpoint, latestOk, tools, toolMark } = d
  return (
    <>
                <div>
                  {latestOk && tools.length === 0 && <p className="mt-3 text-sm text-ink-soft">The server listed no tools{endpoint.auth_token_enc ? '' : ' without credentials. Add a bearer token in settings to see the ones behind sign-in'}.</p>}
                  <div className="mt-4 flex flex-col gap-3">
                    {tools.map((t) => {
                      const mark = toolMark.get(t.name)
                      const params = t.params ?? t.required.map((name) => ({ name, type: '' }))
                      return (
                        <div key={t.name} className="g-glass rounded-[18px] p-5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="break-all font-mono text-[13px] text-ink">{t.name}</span>
                            {mark === 'added' && <span className="g-sev g-sev-medium flex-none">new</span>}
                            {mark && mark !== 'added' && <span className="g-sev g-sev-high flex-none">changed</span>}
                          </div>
                          <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-ink-soft" title={t.description}>{t.description || 'No description.'}</p>
                          {params.length > 0 && (
                            <ul className="mt-3 flex flex-wrap gap-1.5">
                              {params.map((p) => (
                                <li key={p.name} className="rounded-md border border-white/10 px-2 py-0.5 font-mono text-[11px] text-ink-soft">
                                  {p.name}{p.type ? <span className="text-ink-mute">: {p.type}</span> : null}{t.required.includes(p.name) ? <span className="text-[#ffb38a]"> required</span> : null}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
    </>
  )
}

export function ScanLog({ d, limit }: { d: Dashboard; limit?: number }) {
  const { nextScan, limits } = d
  const scans = limit ? d.scans.slice(0, limit) : d.scans
  return (
    <>
                <div className="g-glass p-6">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-2xl">{limit ? 'latest scans' : 'scan log'}</h2>
                    {limit ? (
                      <Link href="/app/history" className="text-xs text-[#ffb38a] hover:text-white">full history</Link>
                    ) : (
                      <span className="text-xs text-ink-mute">every {limits.rescanEveryDays === 1 ? 'day' : `${limits.rescanEveryDays || 7} days`}</span>
                    )}
                  </div>
                  <ol className="mt-4">
                    {scans.map((s) => (
                      <li key={s.id} className="flex items-start justify-between gap-3 border-b border-white/[.07] py-3 last:border-b-0">
                        <span className="min-w-0">
                          <span className="block font-mono text-xs text-ink">{when(s.scanned_at)}</span>
                          <span className="mt-1 block break-words text-xs text-ink-soft">
                            {TRIGGER[s.trigger] ?? s.trigger} · {outcome(s)}{s.alerted ? ' · emailed you' : ''}
                          </span>
                        </span>
                        {s.ok ? (
                          <span className="flex-none text-right font-mono text-xs text-ink-soft"><b className="font-display text-xl font-light text-white">{s.grade}</b> {s.score}</span>
                        ) : (
                          <span className="g-sev g-sev-high flex-none">failed</span>
                        )}
                      </li>
                    ))}
                  </ol>
                  {nextScan && limits.maxEndpoints > 0 && <p className="mt-3 text-xs text-ink-mute">Next scan {when(nextScan)}.</p>}
                </div>
    </>
  )
}


const SEV_FILL: Record<string, string> = {
  critical: '#ff6a2b',
  high: '#ffa36b',
  medium: '#9fa8ff',
  low: 'rgba(255,255,255,.38)',
  info: 'rgba(255,255,255,.16)',
}

/** One sentence on where the endpoint stands, with the findings by severity as a bar. */
export function Verdict({ d }: { d: Dashboard }) {
  const { findings, sevCount, latestOk } = d
  if (!latestOk) return null
  const n = (sev: string) => sevCount.find((x) => x.sev === sev)?.n ?? 0
  const urgent = n('critical') + n('high')
  const first = findings[0]
  const [label, text] =
    urgent > 0
      ? ['needs attention', `${plural(urgent, 'finding')} rated critical or high ${urgent === 1 ? 'is' : 'are'} open. Start with ${first?.id}: ${first?.title}.`]
      : n('medium') > 0
        ? ['worth fixing', `Nothing critical or high. ${plural(n('medium'), 'medium finding')} left to fix, starting with ${first?.id}.`]
        : findings.length > 0
          ? ['in good shape', `Only low and informational findings are open (${findings.length}).`]
          : ['all clear', 'No check raised anything on the last scan.']
  return (
    <section className={`g-glass ${urgent > 0 ? 'g-tint-o' : 'g-tint-b'} rounded-[22px] p-6`}>
      <p className="g-eyebrow">{label}</p>
      <p className="mt-3 max-w-3xl text-[17px] leading-snug text-ink">{text}</p>
      {findings.length > 0 && (
        <>
          <div className="mt-5 flex h-2 gap-[3px] overflow-hidden rounded-full" role="img" aria-label={sevCount.map((x) => `${x.n} ${x.sev}`).join(', ')}>
            {sevCount.map((x) => (
              <span key={x.sev} style={{ flexGrow: x.n, background: SEV_FILL[x.sev] }} className="h-full min-w-[6px] rounded-full" />
            ))}
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-soft">
            {sevCount.map((x) => (
              <li key={x.sev} className="flex items-center gap-2">
                <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: SEV_FILL[x.sev] }} />
                {x.n} {x.sev}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
