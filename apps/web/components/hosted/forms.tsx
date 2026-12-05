'use client'

import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'

async function post(path: string, body?: unknown, method = 'POST'): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const r = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    const data = (await r.json().catch(() => ({}))) as Record<string, unknown>
    return { ok: r.ok, data }
  } catch (e) {
    return { ok: false, data: { error: (e as Error).message } }
  }
}

const inputClass =
  'w-full rounded-full border border-white/10 bg-[rgba(18,18,22,.8)] px-5 py-4 text-[15px] text-ink placeholder:text-[#8e8e98] focus:border-[#ff8a55]/60 focus:outline-none'

export function LoginForm() {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle')
  const [error, setError] = useState('')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setState('busy')
    setError('')
    const res = await post('/api/app/login', { email: email.trim() })
    if (!res.ok) {
      setError(String(res.data.error ?? 'could not send the link'))
      setState('idle')
      return
    }
    setState('sent')
  }

  if (state === 'sent') {
    return (
      <div aria-live="polite">
        <p className="font-display text-3xl leading-tight">check your inbox.</p>
        <p className="mt-3 text-sm leading-relaxed text-ink-soft">
          We sent a sign-in link to <span className="text-white">{email.trim()}</span>. It works once and expires in 20 minutes.
        </p>
        <button type="button" onClick={() => setState('idle')} className="mt-5 text-sm text-[#ffb38a] hover:text-white">
          use a different email
        </button>
      </div>
    )
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor="login-email" className="sr-only">Work email</label>
      <input id="login-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" className={inputClass} />
      <button type="submit" disabled={state === 'busy'} className="g-btn g-btn-o py-4 text-[15px]">
        {state === 'busy' ? 'sending…' : 'email me a sign-in link'}
      </button>
      {error && <p role="alert" className="text-sm text-warn">{error}</p>}
      <p className="text-xs leading-relaxed text-ink-mute">No password. New here? The same link creates your account.</p>
    </form>
  )
}

export function VerifyButton({ token }: { token: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function onClick() {
    setBusy(true)
    setError('')
    const res = await post('/api/app/verify', { token })
    if (!res.ok) {
      setError(String(res.data.error ?? 'could not sign you in'))
      setBusy(false)
      return
    }
    router.replace('/app')
    router.refresh()
  }
  return (
    <div className="flex flex-col gap-3">
      <button type="button" onClick={onClick} disabled={busy} className="g-btn g-btn-o py-4 text-[15px]">
        {busy ? 'signing in…' : 'sign in'}
      </button>
      {error && (
        <p role="alert" className="text-sm text-warn">
          {error} <a href="/app/login" className="underline underline-offset-2 hover:text-white">Get a new link</a>
        </p>
      )}
    </div>
  )
}

export function AccountBar({ email, plan, founding, hasBilling, layout }: { email: string; plan: string; founding: boolean; hasBilling: boolean; layout: 'stack' | 'row' }) {
  const router = useRouter()
  const [error, setError] = useState('')

  async function billing() {
    setError('')
    const res = await post('/api/app/billing/portal')
    if (res.ok && typeof res.data.url === 'string') window.location.assign(res.data.url)
    else setError(String(res.data.error ?? 'could not open billing'))
  }
  async function logout() {
    await post('/api/app/logout')
    router.replace('/app/login')
    router.refresh()
  }
  const planChip = <span className="g-sev g-sev-low">{plan}{founding && plan !== 'free' ? ' · founding' : ''}</span>
  if (layout === 'row') {
    return (
      <div className="flex min-w-0 items-center gap-3 text-[13px] text-ink-soft">
        {error && <span role="alert" className="text-warn">{error}</span>}
        {planChip}
        <button type="button" onClick={logout} className="hover:text-white">sign out</button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3 px-3 text-[13px] text-ink-soft">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-mono text-xs" title={email}>{email}</span>
        {planChip}
      </div>
      {error && <span role="alert" className="text-xs text-warn">{error}</span>}
      <div className="flex gap-4">
        {hasBilling && <button type="button" onClick={billing} className="hover:text-white">billing</button>}
        <button type="button" onClick={logout} className="hover:text-white">sign out</button>
      </div>
    </div>
  )
}

/** Copies text to the clipboard and says so. */
export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setState('copied')
    } catch {
      setState('failed')
    }
    setTimeout(() => setState('idle'), 2000)
  }
  return (
    <button type="button" onClick={copy} className={className ?? 'g-btn g-btn-ghost px-4 py-2 text-xs'}>
      <span aria-live="polite">{state === 'copied' ? 'copied' : state === 'failed' ? 'copy failed — select it by hand' : label}</span>
    </button>
  )
}

const REPORT_STATUS: Record<string, string> = {
  open: 'You reported this as wrong. We are looking at it; it stays in your score until then.',
  confirmed: 'You were right: this was a mistake in our check. It is being fixed.',
  rejected: 'We looked at your report and the finding stands.',
}

/** "This looks wrong": lets the owner report a finding as a false positive. */
export function ReportFinding({ findingId, status }: { findingId: string; status?: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const res = await post('/api/app/findings/report', { findingId, note })
    setBusy(false)
    if (!res.ok) {
      setError(String(res.data.error ?? 'could not send the report'))
      return
    }
    setOpen(false)
    router.refresh()
  }

  if (status) return <p role="status" className="text-xs text-[#c3c8ff]">{REPORT_STATUS[status] ?? REPORT_STATUS.open}</p>
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs text-ink-mute underline decoration-white/20 underline-offset-4 hover:text-white">
        this looks wrong
      </button>
    )
  }
  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-2">
      <label htmlFor={`report-${findingId}`} className="text-xs text-ink-soft">Why is this finding wrong for your server? A person on our side reads this.</label>
      <textarea
        id={`report-${findingId}`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={2000}
        rows={3}
        placeholder="e.g. this endpoint is behind our gateway, which already rejects requests without a token"
        className="w-full rounded-xl border border-white/10 bg-[rgba(18,18,22,.8)] px-4 py-3 text-sm text-ink placeholder:text-[#8e8e98] focus:border-[#ff8a55]/60 focus:outline-none"
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy} className="g-btn g-btn-ghost px-4 py-2 text-xs">{busy ? 'sending…' : 'report as wrong'}</button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-ink-mute hover:text-white">cancel</button>
        {error && <span role="alert" className="text-xs text-warn">{error}</span>}
      </div>
    </form>
  )
}

/** Lists the repositories the GitHub installation grants and lets the owner pick one. */
export function RepoPicker() {
  const router = useRouter()
  const [repos, setRepos] = useState<Array<{ id: number; fullName: string; private: boolean }> | null>(null)
  const [total, setTotal] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(0)

  async function load() {
    setError('')
    try {
      const r = await fetch('/api/app/github/repo')
      const data = (await r.json()) as { repos?: Array<{ id: number; fullName: string; private: boolean }>; total?: number; error?: string }
      if (!r.ok) throw new Error(data.error ?? 'could not load your repositories')
      setRepos(data.repos ?? [])
      setTotal(data.total ?? 0)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function pick(id: number) {
    setBusy(id)
    setError('')
    const res = await post('/api/app/github/repo', { repoId: id })
    setBusy(0)
    if (!res.ok) setError(String(res.data.error ?? 'that did not work'))
    else router.refresh()
  }

  if (repos === null) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={load} className="g-btn g-btn-w">show my repositories</button>
        {error && <span role="alert" className="text-xs text-warn">{error}</span>}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      {repos.length === 0 && <p className="text-sm text-ink-soft">The app has no repository yet. Add one on GitHub, then come back.</p>}
      <ul className="flex flex-col gap-2">
        {repos.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 px-4 py-3">
            <span className="min-w-0 break-all font-mono text-[13px] text-ink">{r.fullName} <span className="text-ink-mute">· {r.private ? 'private' : 'public'}</span></span>
            <button type="button" disabled={busy !== 0} onClick={() => pick(r.id)} className="g-btn g-btn-ghost flex-none px-4 py-2 text-xs">{busy === r.id ? 'saving…' : 'use this one'}</button>
          </li>
        ))}
      </ul>
      {total > repos.length && <p className="text-xs text-ink-mute">Showing the first {repos.length} of {total}. Narrow the app&apos;s access on GitHub to find the right one.</p>}
      {error && <p role="alert" className="text-xs text-warn">{error}</p>}
    </div>
  )
}

/** Scan now and disconnect, for a connected repository. */
export function RepoActions({ canScan }: { canScan: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [confirm, setConfirm] = useState(false)

  async function run(name: string, fn: () => Promise<{ ok: boolean; data: Record<string, unknown> }>) {
    setBusy(name)
    setMsg('')
    const res = await fn()
    setBusy('')
    if (!res.ok) setMsg(String(res.data.error ?? 'that did not work'))
    else router.refresh()
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy !== '' || !canScan} onClick={() => run('scan', () => post('/api/app/github/scan'))} className="g-btn g-btn-ghost px-4 py-2 text-xs">
          {busy === 'scan' ? 'scanning…' : 'scan now'}
        </button>
        {confirm ? (
          <>
            <button type="button" disabled={busy !== ''} onClick={() => run('disconnect', () => post('/api/app/github/repo', undefined, 'DELETE'))} className="g-btn px-4 py-2 text-xs" style={{ background: '#ff6a2b', color: '#000' }}>
              yes, disconnect and delete its scans
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="text-xs text-ink-soft hover:text-white">keep it</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="text-xs text-ink-mute hover:text-white">disconnect</button>
        )}
      </div>
      {msg && <p role="status" className="text-xs text-[#ffb38a]">{msg}</p>}
    </div>
  )
}

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="g-btn g-btn-o">
      print or save as PDF
    </button>
  )
}

/** Turns the public status page and badge on or off, and shows what to paste where. */
export function PublicStatusSettings({ id, enabled, pageUrl, badgeUrl }: { id: string; enabled: boolean; pageUrl: string | null; badgeUrl: string | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle() {
    setBusy(true)
    setError('')
    const res = await post(`/api/app/endpoints/${id}`, { publicEnabled: !enabled }, 'PATCH')
    setBusy(false)
    if (!res.ok) setError(String(res.data.error ?? 'that did not work'))
    else router.refresh()
  }

  const markdown = pageUrl && badgeUrl ? `[![monitored by patchbay](${badgeUrl})](${pageUrl})` : ''
  return (
    <div className="flex flex-col gap-5 text-sm">
      <div className="flex items-center justify-between gap-4">
        <span>
          <span className="block text-ink">public status page and badge</span>
          <span className="text-xs text-ink-mute">shows the host, the grade and the date of the last scan. No findings, no tools.</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Public status page"
          disabled={busy}
          onClick={toggle}
          className={`relative h-[22px] w-[38px] flex-none rounded-full border ${enabled ? 'border-transparent bg-gradient-to-r from-[#ff6a2b] to-[#ffa36b]' : 'border-white/20 bg-white/[.06]'}`}
        >
          <span className={`absolute left-[2px] top-[2px] h-4 w-4 rounded-full transition-transform ${enabled ? 'translate-x-4 bg-black' : 'bg-[#a3a3ad]'}`} />
        </button>
      </div>
      {error && <p role="alert" className="text-xs text-warn">{error}</p>}
      {enabled && pageUrl && badgeUrl && (
        <>
          <div>
            <p className="text-xs text-ink-mute">status page</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <a href={pageUrl} target="_blank" rel="noopener" className="min-w-0 flex-1 break-all font-mono text-xs text-[#ffb38a] hover:text-white">{pageUrl}</a>
              <CopyButton text={pageUrl} label="copy link" />
            </div>
          </div>
          <div>
            <p className="text-xs text-ink-mute">badge for your README or website</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={badgeUrl} alt="monitored by patchbay" height={20} className="mt-2 h-5" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-xl border border-white/10 bg-[#0a0a0d] p-3 text-[11px] leading-relaxed">{markdown}</code>
              <CopyButton text={markdown} label="copy markdown" />
            </div>
          </div>
          <p className="text-xs text-ink-mute">Turning it off takes the page and the badge offline at once. Turning it on again brings back the same address.</p>
        </>
      )}
    </div>
  )
}

export function BillingButton() {
  const [error, setError] = useState('')
  async function open() {
    setError('')
    const res = await post('/api/app/billing/portal')
    if (res.ok && typeof res.data.url === 'string') window.location.assign(res.data.url)
    else setError(String(res.data.error ?? 'could not open billing'))
  }
  return (
    <span className="flex flex-wrap items-center gap-3">
      <button type="button" onClick={open} className="g-btn g-btn-ghost">manage billing</button>
      {error && <span role="alert" className="text-xs text-warn">{error}</span>}
    </span>
  )
}

export function PlanChooser({ founding, billingLive }: { founding: boolean; billingLive: boolean }) {
  const [busy, setBusy] = useState<'' | 'month' | 'year'>('')
  const [error, setError] = useState('')

  async function choose(interval: 'month' | 'year') {
    setBusy(interval)
    setError('')
    const res = await post('/api/app/billing/checkout', { interval })
    if (res.ok && typeof res.data.url === 'string') {
      window.location.assign(res.data.url)
      return
    }
    setError(String(res.data.error ?? 'could not start checkout'))
    setBusy('')
  }
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="g-glass flex flex-col gap-4 p-6">
          <p className="font-display text-2xl">monthly</p>
          <p className="whitespace-nowrap"><span className="font-display text-5xl leading-none">$29.99</span><span className="text-sm text-ink-mute"> / month</span></p>
          <p className="text-sm text-ink-soft">Cancel any time.</p>
          <button type="button" disabled={!billingLive || busy !== ''} onClick={() => choose('month')} className="g-btn g-btn-w mt-auto">
            {busy === 'month' ? 'opening checkout…' : 'start monthly'}
          </button>
        </div>
        <div className="g-glass g-tint-o flex flex-col gap-4 border-[rgba(255,138,85,.45)] p-6">
          <p className="font-display text-2xl">yearly{founding && <span className="g-sev g-sev-critical ml-3 align-middle">founding</span>}</p>
          {founding ? (
            <p className="whitespace-nowrap"><span className="font-display text-5xl leading-none">$149</span><span className="text-sm text-ink-mute"> / year</span><span className="block pt-1 text-xs text-ink-mute">instead of <s>$299</s></span></p>
          ) : (
            <p className="whitespace-nowrap"><span className="font-display text-5xl leading-none">$299</span><span className="text-sm text-ink-mute"> / year · save 17%</span></p>
          )}
          <p className="text-sm text-ink-soft">{founding ? 'Your founding price, for as long as you stay subscribed.' : 'Two months free compared with monthly.'}</p>
          <button type="button" disabled={!billingLive || busy !== ''} onClick={() => choose('year')} className="g-btn g-btn-o mt-auto">
            {busy === 'year' ? 'opening checkout…' : 'start yearly'}
          </button>
        </div>
      </div>
      {!billingLive && <p className="mt-4 text-sm text-ink-soft">Checkout opens on January 1. Your account is ready.</p>}
      {error && <p role="alert" className="mt-4 text-sm text-warn">{error}</p>}
      <p className="mt-4 text-xs text-ink-mute">You pay on Polar&apos;s page, our payment partner. Tax is added there where it applies. We never see your card.</p>
    </div>
  )
}

export function AddEndpointForm({ privateAuth }: { privateAuth: boolean }) {
  const router = useRouter()
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const res = await post('/api/app/endpoints', { url: url.trim(), authToken: token.trim() || undefined })
    if (!res.ok) {
      setError(String(res.data.error ?? 'could not add the endpoint'))
      setBusy(false)
      return
    }
    router.refresh()
  }
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor="ep-url" className="text-sm text-ink-soft">MCP endpoint URL</label>
      <input id="ep-url" type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.example.com/mcp" className={`${inputClass} font-mono text-sm`} />
      {privateAuth && (
        <>
          <label htmlFor="ep-token" className="mt-2 text-sm text-ink-soft">Bearer token <span className="text-ink-mute">— optional, for tool-level checks behind your login</span></label>
          <input id="ep-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="stored encrypted, never shown again" className={`${inputClass} font-mono text-sm`} />
        </>
      )}
      <button type="submit" disabled={busy} className="g-btn g-btn-o mt-2 py-4 text-[15px]">
        {busy ? 'running the first scan…' : 'watch this endpoint'}
      </button>
      {error && <p role="alert" className="text-sm text-warn">{error}</p>}
    </form>
  )
}

export function EndpointActions({ id, alertsEnabled, hasToken, privateAuth, canScan }: { id: string; alertsEnabled: boolean; hasToken: boolean; privateAuth: boolean; canScan: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [token, setToken] = useState('')
  const [confirmRemove, setConfirmRemove] = useState(false)

  async function run(name: string, fn: () => Promise<{ ok: boolean; data: Record<string, unknown> }>, done?: string) {
    setBusy(name)
    setMsg('')
    const res = await fn()
    setBusy('')
    if (!res.ok) {
      setMsg(String(res.data.error ?? 'that did not work'))
      return
    }
    if (done) setMsg(done)
    router.refresh()
  }

  return (
    <div className="flex flex-col gap-5 text-sm">
      <div className="flex items-center justify-between gap-4">
        <span>
          <span className="block text-ink">email me when it gets worse</span>
          <span className="text-xs text-ink-mute">grade drops, new findings, breaking tool changes</span>
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={alertsEnabled}
          aria-label="Email alerts"
          disabled={busy !== ''}
          onClick={() => run('alerts', () => post(`/api/app/endpoints/${id}`, { alertsEnabled: !alertsEnabled }, 'PATCH'))}
          className={`relative h-[22px] w-[38px] flex-none rounded-full border ${alertsEnabled ? 'border-transparent bg-gradient-to-r from-[#ff6a2b] to-[#ffa36b]' : 'border-white/20 bg-white/[.06]'}`}
        >
          <span className={`absolute left-[2px] top-[2px] h-4 w-4 rounded-full transition-transform ${alertsEnabled ? 'translate-x-4 bg-black' : 'bg-[#a3a3ad]'}`} />
        </button>
      </div>

      {privateAuth && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run('token', () => post(`/api/app/endpoints/${id}`, { authToken: token.trim() }, 'PATCH'), token.trim() ? 'token saved' : 'token removed').then(() => setToken(''))
          }}
          className="flex flex-col gap-2"
        >
          <label htmlFor="ep-token-replace" className="text-ink">
            bearer token <span className="text-xs text-ink-mute">— {hasToken ? 'one is stored' : 'none stored'}</span>
          </label>
          <div className="flex gap-2">
            <input id="ep-token-replace" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={hasToken ? 'paste a new one, or leave empty to remove' : 'paste a token'} className="min-w-0 flex-1 rounded-full border border-white/10 bg-[rgba(18,18,22,.8)] px-4 py-2.5 font-mono text-xs text-ink placeholder:text-[#8e8e98] focus:border-[#ff8a55]/60 focus:outline-none" />
            <button type="submit" disabled={busy !== '' || (!token.trim() && !hasToken)} className="g-btn g-btn-ghost px-4 py-2 text-xs">
              {token.trim() ? 'save' : 'remove'}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy !== '' || !canScan} onClick={() => run('scan', () => post(`/api/app/endpoints/${id}/scan`))} className="g-btn g-btn-ghost px-4 py-2 text-xs">
          {busy === 'scan' ? 'scanning…' : 'rescan now'}
        </button>
        {confirmRemove ? (
          <>
            <button type="button" disabled={busy !== ''} onClick={() => run('remove', () => post(`/api/app/endpoints/${id}`, undefined, 'DELETE'))} className="g-btn px-4 py-2 text-xs" style={{ background: '#ff6a2b', color: '#000' }}>
              yes, delete endpoint and history
            </button>
            <button type="button" onClick={() => setConfirmRemove(false)} className="text-xs text-ink-soft hover:text-white">keep it</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirmRemove(true)} className="text-xs text-ink-mute hover:text-white">remove endpoint</button>
        )}
      </div>
      {msg && <p role="status" className="text-xs text-[#ffb38a]">{msg}</p>}
    </div>
  )
}
