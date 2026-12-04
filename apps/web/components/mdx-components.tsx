import type { MDXComponents } from 'mdx/types'
import Link from 'next/link'

/**
 * Shared MDX component overrides for /blog, /vs, /guides.
 *
 * Styles use the site-wide ink / paper / signal color tokens defined
 * in tailwind.config.ts so MDX pages match the look of the hand-built
 * pages under app/methodology, app/audit, app/scan.
 *
 * Internal links keep client-side navigation via next/link; external
 * ones open in a new tab with noopener for the usual phishing-safety
 * reasons.
 */
export const mdxComponents: MDXComponents = {
  h1: ({ children, ...rest }) => (
    <h1 className="mt-10 text-3xl font-semibold text-ink first:mt-0 sm:text-4xl" {...rest}>
      {children}
    </h1>
  ),
  h2: ({ children, ...rest }) => (
    <h2 className="mt-10 text-2xl font-semibold text-ink first:mt-0" {...rest}>
      {children}
    </h2>
  ),
  h3: ({ children, ...rest }) => (
    <h3 className="mt-8 text-xl font-semibold text-ink" {...rest}>
      {children}
    </h3>
  ),
  h4: ({ children, ...rest }) => (
    <h4 className="mt-6 text-lg font-semibold text-ink" {...rest}>
      {children}
    </h4>
  ),
  p: ({ children, ...rest }) => (
    <p className="mt-4 leading-relaxed text-ink-soft" {...rest}>
      {children}
    </p>
  ),
  ul: ({ children, ...rest }) => (
    <ul className="mt-4 list-disc space-y-1 pl-6 text-ink-soft" {...rest}>
      {children}
    </ul>
  ),
  ol: ({ children, ...rest }) => (
    <ol className="mt-4 list-decimal space-y-1 pl-6 text-ink-soft" {...rest}>
      {children}
    </ol>
  ),
  li: ({ children, ...rest }) => (
    <li className="leading-relaxed" {...rest}>
      {children}
    </li>
  ),
  strong: ({ children, ...rest }) => (
    <strong className="font-semibold text-ink" {...rest}>
      {children}
    </strong>
  ),
  em: ({ children, ...rest }) => (
    <em className="italic text-ink-soft" {...rest}>
      {children}
    </em>
  ),
  blockquote: ({ children, ...rest }) => (
    <blockquote className="mt-6 rounded border-l-4 border-ink-mute bg-paper-card px-5 py-4 text-ink-soft" {...rest}>
      {children}
    </blockquote>
  ),
  hr: (props) => <hr className="my-10 border-paper-line" {...props} />,
  code: ({ children, ...rest }) => (
    <code className="rounded bg-paper-card px-1.5 py-0.5 font-mono text-[0.9em] text-ink" {...rest}>
      {children}
    </code>
  ),
  pre: ({ children, ...rest }) => (
    <pre className="mt-6 overflow-x-auto rounded border border-paper-line bg-paper-card p-4 font-mono text-sm leading-relaxed text-ink" {...rest}>
      {children}
    </pre>
  ),
  table: ({ children, ...rest }) => (
    <div className="mt-6 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm text-ink-soft" {...rest}>
        {children}
      </table>
    </div>
  ),
  thead: ({ children, ...rest }) => (
    <thead className="border-b border-paper-line bg-paper-card text-ink" {...rest}>
      {children}
    </thead>
  ),
  th: ({ children, ...rest }) => (
    <th className="px-3 py-2 font-semibold" {...rest}>
      {children}
    </th>
  ),
  td: ({ children, ...rest }) => (
    <td className="border-b border-paper-line px-3 py-2 align-top" {...rest}>
      {children}
    </td>
  ),
  a: ({ href, children, ...rest }) => {
    if (!href) return <a {...rest}>{children}</a>
    const external = /^https?:\/\//.test(href)
    if (external) {
      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-signal underline-offset-2 hover:underline"
          {...rest}
        >
          {children}
        </a>
      )
    }
    return (
      <Link href={href} className="text-signal underline-offset-2 hover:underline" {...rest}>
        {children}
      </Link>
    )
  },
}
