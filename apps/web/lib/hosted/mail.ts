import { Resend } from 'resend'
import type { ScanDiff } from './diff'

/**
 * Transactional mail for the hosted app: the sign-in link and the
 * "something got worse" alert. Same Resend account as lib/email.ts.
 */

const FROM = process.env.RESEND_FROM || 'patchbay <hello@patchbay-mcp.dev>'
const BASE = process.env.NEXT_PUBLIC_BASE_URL || 'https://patchbay-mcp.dev'

type Sent = { ok: boolean; error?: string }

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function shell(eyebrow: string, headline: string, body: string, footer: string): string {
  return `<!doctype html>
<html>
<body style="margin:0;padding:40px 16px;background:#000000;color:#c8c8d0;font-family:Inter,ui-sans-serif,system-ui,sans-serif;line-height:1.6;">
  <div style="max-width:560px;margin:0 auto;">
    <p style="margin:0 0 28px;font-size:13px;color:#f4f4f6;">● patchbay audit</p>
    <div style="border:1px solid rgba(255,255,255,.12);border-radius:22px;padding:32px;background:#0d0d11;">
      <p style="margin:0 0 10px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#ffb38a;">${eyebrow}</p>
      <h1 style="margin:0 0 20px;font-size:28px;line-height:1.15;font-weight:400;letter-spacing:-.02em;color:#f4f4f6;">${headline}</h1>
      ${body}
    </div>
    <p style="margin:28px 0 0;font-size:12px;color:#8e8e98;">${footer}</p>
  </div>
</body>
</html>`
}

function button(href: string, label: string): string {
  return `<p style="margin:24px 0 0;"><a href="${href}" style="display:inline-block;background-color:#ff6a2b;background:linear-gradient(90deg,#ff6a2b,#ffa36b);color:#000000;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:500;font-size:14px;">${label}</a></p>`
}

async function send(to: string, subject: string, text: string, html: string): Promise<Sent> {
  const key = process.env.RESEND_API_KEY
  if (!key) {
    // Local development without Resend: print the mail instead of failing,
    // so the sign-in link can be copied from the terminal.
    if (process.env.NODE_ENV !== 'production') {
      console.log(`\n[mail to ${to}] ${subject}\n${text}\n`)
      return { ok: true }
    }
    return { ok: false, error: 'RESEND_API_KEY not configured' }
  }
  try {
    const result = await new Resend(key).emails.send({ from: FROM, to, subject, text, html })
    if (result.error) return { ok: false, error: result.error.message }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

export async function sendLoginMail(input: { email: string; token: string; ttlMinutes: number }): Promise<Sent> {
  const link = `${BASE}/app/verify?token=${encodeURIComponent(input.token)}`
  const text = [
    'Sign in to patchbay audit:',
    link,
    '',
    `The link works once and expires in ${input.ttlMinutes} minutes.`,
    'If you did not ask for it, ignore this email — nothing happens without the link.',
  ].join('\n')
  const html = shell(
    'sign in',
    'Your sign-in link',
    `<p style="margin:0;">Works once, expires in ${input.ttlMinutes} minutes.</p>${button(link, 'Sign in to patchbay')}`,
    'If you did not ask for this, ignore it — nothing happens without the link.',
  )
  return send(input.email, 'Your patchbay sign-in link', text, html)
}

export async function sendRegressionMail(input: { email: string; url: string; diff: ScanDiff }): Promise<Sent> {
  const host = new URL(input.url).host
  const { diff } = input
  const appUrl = `${BASE}/app`
  const gradeMoved = diff.gradeBefore !== diff.gradeAfter
  const subject = gradeMoved
    ? `${host} dropped from ${diff.gradeBefore} to ${diff.gradeAfter}`
    : `${host}: ${diff.reasons.length} change${diff.reasons.length === 1 ? '' : 's'} to look at`

  const fixes = diff.newFindings.filter((f) => f.fix).slice(0, 3)
  const text = [
    `Your MCP server at ${host} got worse since the last scan.`,
    '',
    ...diff.reasons.map((r) => `- ${r}`),
    ...(fixes.length ? ['', 'Fixes:', ...fixes.map((f) => `- ${f.id}: ${f.fix}`)] : []),
    '',
    `Details: ${appUrl}`,
    '',
    `You get this email only when a scan is worse than the one before. Turn alerts off at ${appUrl}.`,
  ].join('\n')

  const reasons = diff.reasons.map((r) => `<li style="margin:0 0 8px;">${esc(r)}</li>`).join('')
  const fixHtml = fixes.length
    ? `<p style="margin:20px 0 8px;color:#f4f4f6;">Fixes</p>` +
      fixes.map((f) => `<p style="margin:0 0 10px;font-size:14px;"><span style="font-family:ui-monospace,Menlo,monospace;color:#ffb38a;">${esc(f.id)}</span> — ${esc(f.fix ?? '')}</p>`).join('')
    : ''
  const html = shell(
    esc(host),
    gradeMoved ? `Grade ${esc(diff.gradeBefore)} → ${esc(diff.gradeAfter)}` : 'Something changed for the worse',
    `<p style="margin:0 0 14px;">Score ${diff.scoreBefore} → <strong style="color:#ffffff;">${diff.scoreAfter}</strong> since the last scan.</p>
     <ul style="margin:0;padding-left:20px;">${reasons}</ul>${fixHtml}${button(appUrl, 'See what changed')}`,
    `You get this email only when a scan is worse than the one before. Turn alerts off in <a href="${appUrl}" style="color:#8e8e98;">your dashboard</a>.`,
  )
  return send(input.email, subject, text, html)
}

/**
 * Tells us that a customer reported a finding as wrong. Goes to
 * PATCHBAY_REPORTS_TO (default hello@patchbay-mcp.dev), never to the customer.
 */
export async function sendFalsePositiveMail(input: {
  reporter: string
  url: string
  finding: { id: string; title: string; severity: string; evidence?: string }
  note: string
}): Promise<Sent> {
  const to = process.env.PATCHBAY_REPORTS_TO || 'hello@patchbay-mcp.dev'
  const f = input.finding
  const text = [
    `${input.reporter} reported ${f.id} as wrong.`,
    '',
    `Endpoint: ${input.url}`,
    `Finding: ${f.id} — ${f.title} (${f.severity})`,
    f.evidence ? `Evidence shown: ${f.evidence}` : '',
    '',
    `Their note: ${input.note || '(none)'}`,
  ].filter((l) => l !== '').join('\n')
  const html = shell(
    'false positive report',
    `${esc(f.id)} reported as wrong`,
    `<p style="margin:0 0 12px;">${esc(input.reporter)} · ${esc(input.url)}</p>
     <p style="margin:0 0 12px;color:#f4f4f6;">${esc(f.title)} (${esc(f.severity)})</p>
     ${f.evidence ? `<p style="margin:0 0 12px;font-family:ui-monospace,Menlo,monospace;font-size:12px;">${esc(f.evidence)}</p>` : ''}
     <p style="margin:0;"><b style="color:#f4f4f6;">Their note:</b> ${esc(input.note || '(none)')}</p>`,
    'Internal mail from the hosted dashboard.',
  )
  return send(to, `False positive report: ${f.id} on ${new URL(input.url).host}`, text, html)
}

/** "A push made your repository worse": new findings of medium or above. */
export async function sendRepoAlertMail(input: {
  email: string
  repo: string
  sha: string
  commitMessage: string
  findings: Array<{ id: string; severity: string; title: string; path?: string; line?: number }>
}): Promise<Sent> {
  const list = input.findings.slice(0, 8)
  const where = (f: { path?: string; line?: number }) => (f.path ? ` — ${f.path}${f.line ? `:${f.line}` : ''}` : '')
  const text = [
    `New findings in ${input.repo} at ${input.sha.slice(0, 7)} (${input.commitMessage || 'no commit message'}):`,
    '',
    ...list.map((f) => `- [${f.severity}] ${f.id}: ${f.title}${where(f)}`),
    input.findings.length > list.length ? `…and ${input.findings.length - list.length} more` : '',
    '',
    `Details: ${BASE}/app/repository`,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
  const html = shell(
    'repository got worse',
    `${input.findings.length} new finding${input.findings.length === 1 ? '' : 's'} in ${esc(input.repo)}`,
    `<p style="margin:0 0 16px;">Commit <span style="font-family:ui-monospace,Menlo,monospace;">${esc(input.sha.slice(0, 7))}</span> · ${esc(input.commitMessage || 'no commit message')}</p>
     <ul style="margin:0;padding-left:18px;">${list.map((f) => `<li style="margin:0 0 8px;"><b style="color:#f4f4f6;">${esc(f.id)}</b> (${esc(f.severity)}) ${esc(f.title)}<span style="font-family:ui-monospace,Menlo,monospace;font-size:12px;">${esc(where(f))}</span></li>`).join('')}</ul>
     ${button(`${BASE}/app/repository`, 'open the repository page')}`,
    'You get this because alerts are on for your endpoint. Switch them off under settings.',
  )
  return send(input.email, `${input.findings.length} new finding${input.findings.length === 1 ? '' : 's'} in ${input.repo}`, text, html)
}
