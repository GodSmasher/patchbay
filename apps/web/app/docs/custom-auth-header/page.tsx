import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = {
  title: 'Scan API-token MCP servers with --auth-header · patchbay',
  description:
    'How to scan MCP servers that use a custom auth header (x-api-key, Authorization: Token ...) instead of OAuth. CLI, web, MCP tool, and the privacy promise.',
  alternates: { canonical: '/docs/custom-auth-header' },
}

export default function CustomAuthHeaderPage() {
  return (
    <main className="min-h-screen bg-paper text-ink px-6 py-16">
      <div className="mx-auto max-w-3xl">
        <nav className="mb-10 text-sm text-ink-mute">
          <Link href="/" className="hover:text-ink">patchbay</Link>
          <span className="mx-2">/</span>
          <Link href="/docs" className="hover:text-ink">docs</Link>
          <span className="mx-2">/</span>
          <span className="text-ink-soft">custom-auth-header</span>
        </nav>

        <p className="text-xs uppercase tracking-wider text-ink-mute mb-2">scanner feature</p>
        <h1 className="text-3xl font-semibold text-ink">Scan servers that use a custom auth header</h1>
        <p className="mt-4 text-ink-soft">
          Most MCP servers use OAuth 2.1, and the scanner probes them without
          credentials. Some servers use a simple API-token scheme — a bearer
          token on a non-standard header, or a non-Bearer scheme on <code>Authorization</code>.
          Those servers reject our probe at the auth gate and the report
          reads <em>auth-walled, not audited</em>.
        </p>
        <p className="mt-4 text-ink-soft">
          Pass your own auth header and the scanner sends it on every request.
          The audit then runs against the authenticated surface the way your
          clients see it.
        </p>

        <section className="mt-10 rounded-lg border border-paper-line bg-paper-card p-6">
          <h2 className="text-lg font-semibold text-ink">Privacy</h2>
          <ul className="mt-3 space-y-2 text-sm text-ink-soft">
            <li>Your header is sent only to the target server you named.</li>
            <li>The value is never stored. We never log it, never persist it, never see it on the stored report.</li>
            <li>The stored report keeps one boolean: that an auth header was used. That lets us render a badge on the report page so readers understand which checks had reachability on the scan.</li>
            <li>Nothing about the header name, value, length or shape leaves the request that carries it.</li>
          </ul>
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-semibold text-ink">CLI</h2>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-all rounded border border-paper-line bg-paper px-3 py-2 text-xs text-ink-soft code">
{`npx -y @patchbay-nebius/agent audit https://your-server.example.com/mcp \\
  --auth-header "x-api-key: sk-..."`}
          </pre>
          <p className="mt-3 text-sm text-ink-soft">
            The flag takes a <code>Name: value</code> pair. For Bearer tokens
            keep using <code>--auth=&lt;token&gt;</code>, which is the short form
            of <code>--auth-header &quot;Authorization: Bearer ...&quot;</code>. Set
            <code>PATCHBAY_AUDIT_AUTH_HEADER</code> to pin the header without
            putting it in shell history.
          </p>
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-semibold text-ink">Web</h2>
          <p className="mt-3 text-sm text-ink-soft">
            On <Link href="/scan" className="underline underline-offset-2 hover:text-ink">/scan</Link>, open <em>advanced: custom auth header</em> under the URL input. Enter the header name and value; the scan runs with them, the report page shows a badge, and nothing about the value survives the request.
          </p>
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-semibold text-ink">Non-Bearer Authorization</h2>
          <p className="mt-3 text-sm text-ink-soft">
            Servers that use a non-Bearer scheme on <code>Authorization</code>
            are supported the same way:
          </p>
          <pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-all rounded border border-paper-line bg-paper px-3 py-2 text-xs text-ink-soft code">
{`--auth-header "Authorization: Token abc123"
--auth-header "Authorization: SSWS 00ABC..."`}
          </pre>
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-semibold text-ink">Current scope</h2>
          <p className="mt-3 text-sm text-ink-soft">
            The <code>acceptedAuthHeader</code> classification on the report
            resolves to <code>bearer</code> or <code>api-key</code>. OAuth-adjacent
            schemes that need their own treatment on the audit side (DPoP, Basic,
            Digest, Hawk) still work for scanning — the header is sent verbatim —
            but are not yet classified as their own category in the report
            summary. That is a future enhancement, not a limitation of what gets
            scanned.
          </p>
        </section>

        <section className="mt-10">
          <h2 className="text-lg font-semibold text-ink">MCP tool</h2>
          <p className="mt-3 text-sm text-ink-soft">
            The patchbay MCP server (<code>@patchbay-nebius/mcp</code>) exposes
            the same option as <code>authHeader: { '{ name, value }' }</code>.
          </p>
        </section>

        <section className="mt-16 pt-8 border-t border-paper-line">
          <p className="text-sm text-ink-mute">
            Related: <Link href="/docs" className="underline underline-offset-2 hover:text-ink">all checks</Link> ·{' '}
            <Link href="/methodology" className="underline underline-offset-2 hover:text-ink">methodology</Link>
          </p>
        </section>
      </div>
    </main>
  )
}
