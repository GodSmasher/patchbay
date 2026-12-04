import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ContentFrontmatterSchema,
  loadAllContent,
  loadContentEntry,
  loadContentSection,
  SECTIONS,
} from './content'

let root: string
let prevEnv: string | undefined

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'patchbay-content-'))
  for (const s of SECTIONS) mkdirSync(join(root, s), { recursive: true })
  prevEnv = process.env.PATCHBAY_CONTENT_ROOT
  process.env.PATCHBAY_CONTENT_ROOT = root
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  if (prevEnv === undefined) delete process.env.PATCHBAY_CONTENT_ROOT
  else process.env.PATCHBAY_CONTENT_ROOT = prevEnv
})

function write(section: string, slug: string, frontmatter: Record<string, unknown>, body = 'hi'): void {
  const fm = Object.entries(frontmatter)
    .map(([k, v]) => {
      if (typeof v === 'string') return `${k}: "${v.replace(/"/g, '\\"')}"`
      if (typeof v === 'boolean' || typeof v === 'number') return `${k}: ${v}`
      if (Array.isArray(v)) return `${k}:\n${v.map((x) => `  - ${typeof x === 'string' ? `"${x}"` : x}`).join('\n')}`
      if (v && typeof v === 'object') {
        const lines = Object.entries(v as Record<string, unknown>).map(([kk, vv]) => `  ${kk}: ${JSON.stringify(vv)}`)
        return `${k}:\n${lines.join('\n')}`
      }
      return `${k}: ${JSON.stringify(v)}`
    })
    .join('\n')
  writeFileSync(join(root, section, `${slug}.mdx`), `---\n${fm}\n---\n\n${body}\n`)
}

describe('ContentFrontmatterSchema', () => {
  it('rejects non-ISO dates', () => {
    const r = ContentFrontmatterSchema.safeParse({
      title: 'x',
      date: '2026/01/01',
      summary: 'long enough summary string',
    })
    expect(r.success).toBe(false)
  })

  it('defaults draft:true and author:patchbay', () => {
    const r = ContentFrontmatterSchema.parse({
      title: 'x',
      date: '2026-01-01',
      summary: 'long enough summary string',
    })
    expect(r.draft).toBe(true)
    expect(r.author).toBe('patchbay')
  })

  it('accepts competitor and steps', () => {
    const r = ContentFrontmatterSchema.parse({
      title: 'x',
      date: '2026-01-01',
      summary: 'long enough summary string',
      competitor: { name: 'mcp-scan', url: 'https://example.com' },
      steps: ['do a', 'do b'],
    })
    expect(r.competitor?.name).toBe('mcp-scan')
    expect(r.steps).toEqual(['do a', 'do b'])
  })
})

describe('loader', () => {
  it('hides drafts from section listings by default', () => {
    write('blog', 'public-one', { title: 'Published', date: '2026-01-02', summary: 'a readable summary', draft: false })
    write('blog', 'draft-one', { title: 'Draft', date: '2026-01-01', summary: 'a readable summary', draft: true })
    const entries = loadContentSection('blog')
    expect(entries.map((e) => e.slug)).toEqual(['public-one'])
  })

  it('returns drafts when includeDrafts=true', () => {
    write('blog', 'public-one', { title: 'Published', date: '2026-01-02', summary: 'a readable summary', draft: false })
    write('blog', 'draft-one', { title: 'Draft', date: '2026-01-01', summary: 'a readable summary', draft: true })
    const entries = loadContentSection('blog', true)
    expect(entries.map((e) => e.slug).sort()).toEqual(['draft-one', 'public-one'])
  })

  it('sorts section listings by date descending', () => {
    write('blog', 'old', { title: 'Old', date: '2026-01-01', summary: 'a readable summary', draft: false })
    write('blog', 'new', { title: 'New', date: '2026-06-01', summary: 'a readable summary', draft: false })
    const entries = loadContentSection('blog')
    expect(entries.map((e) => e.slug)).toEqual(['new', 'old'])
  })

  it('loadContentEntry hides drafts by default', () => {
    write('guides', 'wip', { title: 'WIP', date: '2026-01-01', summary: 'a readable summary', draft: true })
    expect(loadContentEntry('guides', 'wip')).toBeNull()
    expect(loadContentEntry('guides', 'wip', true)).not.toBeNull()
  })

  it('loadAllContent spans every section', () => {
    write('blog', 'b', { title: 'B', date: '2026-01-01', summary: 'a readable summary', draft: false })
    write('vs', 'v', {
      title: 'V',
      date: '2026-01-02',
      summary: 'a readable summary',
      draft: false,
      competitor: { name: 'c', url: 'https://x.test' },
    })
    write('guides', 'g', { title: 'G', date: '2026-01-03', summary: 'a readable summary', draft: false })
    const all = loadAllContent()
    expect(all.map((e) => `${e.section}/${e.slug}`).sort()).toEqual(['blog/b', 'guides/g', 'vs/v'])
  })

  it('fails loudly on invalid frontmatter in dev', () => {
    // process.env is declared `readonly` in @types/node — cast once so
    // we can set/restore NODE_ENV around the assertion.
    const env = process.env as Record<string, string | undefined>
    const prev = env.NODE_ENV
    env.NODE_ENV = 'development'
    try {
      write('blog', 'bad', { title: 'X', date: 'not-iso', summary: 'a readable summary' })
      expect(() => loadContentSection('blog')).toThrow(/frontmatter invalid/)
    } finally {
      if (prev === undefined) delete env.NODE_ENV
      else env.NODE_ENV = prev
    }
  })

  it('skips broken frontmatter files in production', () => {
    const env = process.env as Record<string, string | undefined>
    const prev = env.NODE_ENV
    env.NODE_ENV = 'production'
    try {
      write('blog', 'bad', { title: 'X', date: 'not-iso', summary: 'a readable summary' })
      write('blog', 'good', { title: 'Y', date: '2026-01-01', summary: 'a readable summary', draft: false })
      const entries = loadContentSection('blog')
      expect(entries.map((e) => e.slug)).toEqual(['good'])
    } finally {
      if (prev === undefined) delete env.NODE_ENV
      else env.NODE_ENV = prev
    }
  })
})
