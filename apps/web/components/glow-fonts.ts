import localFont from 'next/font/local'

/**
 * Glow design system for the audit product pages. The font files live in
 * this repository (./fonts, variable woff2, latin subset, SIL Open Font
 * License), so neither the build nor a visitor's browser calls Google.
 * That keeps the privacy page's "no trackers" promise intact and stops
 * builds from failing when the font download does.
 */
export const jost = localFont({
  src: './fonts/jost-latin-wght-normal.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-jost',
  display: 'swap',
})
export const inter = localFont({
  src: './fonts/inter-latin-wght-normal.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-inter',
  display: 'swap',
})
