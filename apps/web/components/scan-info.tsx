import Link from 'next/link'
import { DOCS } from '@/app/docs/_data'
import gradeStats from '../public/dashboard/grade-stats.json'

const n = (value: number) => value.toLocaleString('en-US')

/**
 * Static content below the /scan form. The form itself is a client component
 * with two sentences of text, which gives search engines nothing to index.
 * Everything here is server-rendered.
 */

// Checks the hosted scan cannot run, with the reason shown to the reader.
const CLI_ONLY: Record<string, string> = {
  'secret-001': 'needs the source directory',
  'secret-002': 'needs the source directory',
  'auth-006': 'opt-in probe',
  'audience-001': 'opt-in probe, needs your token',
  'audience-002': 'opt-in probe, needs your token',
  'manifest-001': 'needs a pinned earlier run',
  'manifest-002': 'needs a pinned earlier run',
  'pkce-001': 'opt-in probe, registers a client via DCR',
  'pkce-002': 'opt-in probe, registers a client via DCR',
  'implicit-001': 'opt-in probe, registers a client via DCR',
  'redirect-002': 'opt-in probe, registers a client via DCR',
}

const GROUPS: { title: string; prefixes: string[] }[] = [
  { title: 'Authentication and OAuth', prefixes: ['auth-', 'audience-', 'resource-', 'redirect-', 'iss-', 'pkce-', 'implicit-'] },
  { title: 'Scopes', prefixes: ['scope-'] },
  { title: 'Transport', prefixes: ['transport-', 'headers-'] },
  { title: 'Secrets', prefixes: ['secret-'] },
  { title: 'Tools', prefixes: ['manifest-', 'poisoning-'] },
]

export const SCAN_FAQ: { q: string; a: string }[] = [
  {
    q: 'What does the scan send to my server?',
    a: 'MCP initialize requests to find the endpoint. A tools/list request without credentials and one each with a dummy bearer token and a dummy API key, to see whether the server accepts anything. Requests for the OAuth and AI catalog documents under /.well-known. One tools/list request with a foreign Origin header. If the server publishes a token endpoint, two requests that compare how it treats localhost and 127.0.0.1. It does not call any of the server tools.',
  },
  {
    q: 'How is the grade calculated?',
    a: 'Every server starts at 100. A critical finding costs 30 points, a high finding 15, a medium finding 5 and a low finding 1. Info findings cost nothing. 95 and above is an A+, 85 an A, 75 a B, 60 a C, 40 a D and anything below is an F.',
  },
  {
    q: 'What if my server requires a login?',
    a: 'Then the scan only sees what is public: the transport and the OAuth metadata. A good grade in that case means the public surface looks right. It says nothing about what happens after authentication.',
  },
  {
    q: 'Does a good grade mean the server is safe?',
    a: 'No. It means the checks that ran did not find a problem. The scan does not review what the tools do, how the server handles data or whether its dependencies are up to date.',
  },
  {
    q: 'Who can see the report?',
    a: 'Anyone with the link. Reports are public and kept for 90 days. Only scan servers that are already reachable from the internet.',
  },
  {
    q: 'Can I run this in CI or against localhost?',
    a: 'Yes, with the open source CLI. It runs on your machine, reaches localhost and can fail a build on findings above a severity you choose.',
  },
]

export function ScanInfo() {
  // auth-004 is retired: it looked for a metadata field no standard defines.
  const checks = DOCS.filter((d) => !['check-crashed', 'probe-001', 'auth-004'].includes(d.id))

  return (
    <div className="bg-paper text-ink px-6 pb-20">
      <div className="mx-auto max-w-2xl space-y-16">
        <section aria-labelledby="scan-checks">
          <h2 id="scan-checks" className="text-2xl font-semibold text-ink">
            What the scanner checks
          </h2>
          <p className="mt-3 text-ink-soft">
            patchbay audit looks at how an MCP server handles authentication, OAuth 2.1 metadata,
            scopes, transport and tool descriptions. Each finding links to an explanation and a fix. Checks marked
            CLI need something a URL alone cannot provide, so they only run in the{' '}
            <a
              href="https://github.com/GodSmasher/patchbay"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-4 hover:text-ink"
            >
              open source CLI
            </a>
            .
          </p>

          <div className="mt-8 space-y-8">
            {GROUPS.map((g) => {
              const items = checks.filter((c) => g.prefixes.some((p) => c.id.startsWith(p)))
              if (items.length === 0) return null
              return (
                <div key={g.title}>
                  <h3 className="text-sm uppercase tracking-wide text-ink-mute">{g.title}</h3>
                  <ul className="mt-3 divide-y divide-paper-line border-y border-paper-line">
                    {items.map((c) => (
                      <li key={c.id} className="flex items-baseline justify-between gap-4 py-3">
                        <Link href={`/docs/${c.id}`} className="text-ink-soft hover:text-ink">
                          {c.title}
                        </Link>
                        <span className="shrink-0 text-right font-mono text-xs text-ink-mute">
                          {c.id.toUpperCase()}
                          {CLI_ONLY[c.id] ? <span className="block">CLI: {CLI_ONLY[c.id]}</span> : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        </section>

        <section aria-labelledby="scan-data">
          <h2 id="scan-data" className="text-2xl font-semibold text-ink">
            What scans of public MCP servers show
          </h2>
          <p className="mt-3 text-ink-soft">
            Snapshot from {gradeStats.capturedAt.slice(0, 10)}: {n(gradeStats.cohortSize)} public MCP
            server URLs from the official registry, scanned without credentials. Rescanned weekly.
          </p>
          <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded border border-paper-line bg-paper-line sm:grid-cols-4">
            {[
              [n(gradeStats.cohortSize), 'server URLs in registry'],
              [n(gradeStats.graded), 'reachable + graded'],
              [n(gradeStats.authGap.heavyWriteNoAuth), 'heavy-write tools, no OAuth'],
              [n(gradeStats.dOrF), 'grade D or F'],
            ].map(([value, label]) => (
              <div key={label} className="flex flex-col bg-paper-card p-4">
                <dt className="order-2 text-xs text-ink-mute">{label}</dt>
                <dd className="text-2xl font-semibold text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 text-sm text-ink-soft">
            Full grade breakdown and every per-server report on the{' '}
            <Link href="/leaderboard" className="underline underline-offset-4 hover:text-ink">
              leaderboard
            </Link>
            . Pattern writeups on the{' '}
            <Link href="/blog" className="underline underline-offset-4 hover:text-ink">
              blog
            </Link>
            .
          </p>
        </section>

        <section aria-labelledby="scan-faq">
          <h2 id="scan-faq" className="text-2xl font-semibold text-ink">
            Questions
          </h2>
          <dl className="mt-6 space-y-6">
            {SCAN_FAQ.map((f) => (
              <div key={f.q}>
                <dt className="font-medium text-ink">{f.q}</dt>
                <dd className="mt-1 text-ink-soft">{f.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  )
}
