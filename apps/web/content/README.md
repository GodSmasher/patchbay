# content/

MDX source for `/blog`, `/vs`, `/guides`. One `.mdx` file per published
page, slug is the filename.

## Frontmatter

Validated by `apps/web/lib/content.ts` (`ContentFrontmatterSchema`).
Required: `title`, `date` (ISO `YYYY-MM-DD`), `summary`. Defaults:
`draft: true`, `author: 'patchbay'`.

```yaml
---
title: "patchbay vs mcp-scan"
date: 2026-01-01
summary: "Side by side with mcp-scan on five real public MCP servers. What each one catches, what it misses, when to pick which."
draft: false
author: patchbay          # or 'sarah' for signed first-person pieces
readingMinutes: 7
competitor:               # /vs only — surfaces as schema.org SoftwareApplication
  name: mcp-scan
  url: https://github.com/example/mcp-scan
steps:                    # /guides only — surfaces as schema.org HowTo
  - "Install the patchbay CLI"
  - "Run an unauthenticated scan"
---
```

## Draft workflow

`draft: true` (the default) hides a page from the index, sitemap and
direct URL in production. In dev (`NODE_ENV !== 'production'`) drafts
are reachable by URL for review.

## Dates

Store dates as `YYYY-MM-DD`. They sort as strings and render the same in
every time zone.

## Author

`patchbay` emits a schema.org `Organization` byline. `sarah` emits a
`Person` byline. Add more named authors in `components/content-layout.tsx`
when needed.
