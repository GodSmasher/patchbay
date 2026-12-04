import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import matter from 'gray-matter'
import { z } from 'zod'

/**
 * Content loader for MDX pages under `apps/web/content/{blog,vs,guides}/`.
 *
 * Each `.mdx` file carries frontmatter validated by the schema below. The
 * body is raw MDX rendered at request time by `next-mdx-remote`. Drafts
 * are hidden from the public index, sitemap and route look-up by default
 * (set `draft: false` in frontmatter to publish).
 *
 * This runs server-side only (`node:fs`). Pages that call it must be
 * dynamic or statically rendered at build.
 */

export type Section = 'blog' | 'vs' | 'guides'
export const SECTIONS: readonly Section[] = ['blog', 'vs', 'guides'] as const

// Dates stored as ISO `YYYY-MM-DD` so that frontmatter stays
// comparable with string sort and renders identically in every tz.
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/

const CompetitorSchema = z.object({
  name: z.string().min(1),
  url: z.string().url(),
  oneLiner: z.string().optional(),
})

export const ContentFrontmatterSchema = z.object({
  title: z.string().min(1).max(200),
  date: z.string().regex(ISO_DATE_RE, 'date must be ISO YYYY-MM-DD'),
  summary: z.string().min(10).max(400),
  draft: z.boolean().default(true),
  // Author handling: Organization patchbay by default; set to 'sarah' to
  // mark the page as a signed first-person piece (schema.org Person).
  author: z.enum(['patchbay', 'sarah']).default('patchbay'),
  readingMinutes: z.number().int().positive().optional(),
  /**
   * Override the canonical URL. Only set when the page should defer its
   * SEO signal to a different URL (syndication case). Default is the
   * natural `${BASE_URL}/${section}/${slug}`.
   */
  canonical: z.string().url().optional(),
  // `/vs/` specific — competitor the page compares against. The URL shape
  // is `/vs/<competitor.slug>`.
  competitor: CompetitorSchema.optional(),
  // `/guides/` specific — numbered steps, emits schema.org HowTo when set.
  steps: z.array(z.string().min(1)).optional(),
})

export type ContentFrontmatter = z.infer<typeof ContentFrontmatterSchema>

export interface ContentEntry {
  section: Section
  slug: string
  frontmatter: ContentFrontmatter
  body: string
}

function contentDir(): string {
  // `process.cwd()` is `apps/web/` when Next runs; content/ sits next to app/.
  // Tests override via PATCHBAY_CONTENT_ROOT so they can point at a fixture
  // tree without chdir-ing (Vitest shares cwd across the worker).
  const override = process.env.PATCHBAY_CONTENT_ROOT
  if (override) return override
  return join(process.cwd(), 'content')
}

function loadSection(section: Section): ContentEntry[] {
  const dir = join(contentDir(), section)
  if (!existsSync(dir)) return []
  const files = readdirSync(dir).filter((f) => f.endsWith('.mdx'))
  const out: ContentEntry[] = []
  for (const f of files) {
    const raw = readFileSync(join(dir, f), 'utf8')
    const { data, content } = matter(raw)
    const parsed = ContentFrontmatterSchema.safeParse(data)
    if (!parsed.success) {
      // Fail loudly in dev; in prod, skip the broken file so one bad
      // frontmatter doesn't take the whole section down.
      if (process.env.NODE_ENV !== 'production') {
        throw new Error(`[content] ${section}/${f} frontmatter invalid: ${parsed.error.message}`)
      }
      continue
    }
    out.push({ section, slug: f.replace(/\.mdx$/, ''), frontmatter: parsed.data, body: content })
  }
  return out
}

export function loadContentSection(section: Section, includeDrafts = false): ContentEntry[] {
  const entries = loadSection(section).sort((a, b) =>
    b.frontmatter.date.localeCompare(a.frontmatter.date),
  )
  return includeDrafts ? entries : entries.filter((e) => !e.frontmatter.draft)
}

export function loadContentEntry(section: Section, slug: string, includeDrafts = false): ContentEntry | null {
  const entry = loadSection(section).find((e) => e.slug === slug)
  if (!entry) return null
  if (!includeDrafts && entry.frontmatter.draft) return null
  return entry
}

export function loadAllContent(includeDrafts = false): ContentEntry[] {
  return SECTIONS.flatMap((s) => loadContentSection(s, includeDrafts))
}
