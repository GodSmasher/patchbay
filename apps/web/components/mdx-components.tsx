import type { MDXComponents } from 'mdx/types'
import Link from 'next/link'

/**
 * Shared MDX component overrides for `/blog`, `/vs`, `/guides`.
 *
 * Internal links keep client-side navigation via `next/link`; external
 * ones open in a new tab with `noopener` for the usual phishing-safety
 * reasons. No fancy prose styling here — the surrounding ContentLayout
 * owns typography via Tailwind `prose`.
 */
export const mdxComponents: MDXComponents = {
  a: ({ href, children, ...rest }) => {
    if (!href) return <a {...rest}>{children}</a>
    const external = /^https?:\/\//.test(href)
    if (external) {
      return (
        <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
          {children}
        </a>
      )
    }
    return (
      <Link href={href} {...rest}>
        {children}
      </Link>
    )
  },
}
