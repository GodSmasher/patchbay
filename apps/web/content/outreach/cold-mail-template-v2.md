---
title: Cold-mail template v2 (softer, public-by-design option first)
version: v2
author: Fable (SEO session) with CTO review
status: ready for use
first-use: after cold-mail cron resumes (currently paused per PR #88 until scanner-side false-positive mitigations are live)
supersedes: v1 (Nov 24 batch A / Nov 26 batch B / Nov 29 batch C)
---

## Why this template exists

The Nov 29 D/F outreach (208 recipients) landed with a ~21.6% false-positive
rate against public-by-design read-only servers — two operators replied
publicly flagging the mis-grade before the batch was 6 hours old. v1
template fired findings first and buried the public-by-design remediation
path; this was bad first-impression burn even on recipients the scanner was
actually right about.

v2 leads with the public-by-design self-serve downgrade option BEFORE
findings. Frames the Grade X as "our scanner's wrong default, not yours" when
the server is intentionally public. For recipients whose server genuinely
has the issues, findings still land with full fix recipes.

## When to use

- First-touch outreach only (follow-ups use a different template)
- Cron and local scripts both substitute the placeholders listed below
- Subject line keeps the grade + one-line primary finding, softer than
  "Grade F" bomb

## Placeholders

| token | source | example |
|---|---|---|
| `[hostname]` | leaderboard entry `.host` | `wave.co` |
| `[grade]` | leaderboard entry `.grade` | `D`, `F` |
| `[primary finding one-line]` | top finding id + short description | `no authentication required` |
| `[CHECK-ID]` | top 1-2 finding IDs | `AUTH-001`, `SCOPE-001` |
| `[slug]` | leaderboard entry `.slug` | `wave-co` |
| `[encoded-endpoint]` | URI-encoded `.url` | `https%3A%2F%2Fwave.co%2Fmcp` |

## Template

**Subject:** `Your MCP server [hostname] - [primary finding one-line]`

**Body (plain text):**

```
Hi,

your MCP server at [hostname] currently grades [grade] on our weekly public scan. Before anything else: if the endpoint is intentionally public-by-design (read-only catalog, no user data, no state-changing writes), the Grade [grade] is our scanner's wrong default, not yours. You can downgrade it to info by publishing a short declaration at /.well-known/ai-catalog.json. Shape and docs: https://patchbay-mcp.dev/audit/docs/ai-catalog

If the endpoint is NOT intentionally public, the specific flags our scanner saw:

* [CHECK-ID]: [one-line plain-English description]
* [CHECK-ID]: [one-line plain-English description]

Full report with fix recipes (Auth0, Clerk, WorkOS, Fastify, Express):
https://patchbay-mcp.dev/leaderboard/[slug]

Rescan yourself any time:
https://patchbay-mcp.dev/scan?url=[encoded-endpoint]

We rescan the public registry weekly. For a diff alert when something on your endpoint changes (new tools, scopes, headers, or a fix), there's a founding-spot waitlist for scheduled rescans:
https://patchbay-mcp.dev/early-access?ref=df-outreach

No pressure. Report is free either way. No further mails from me on this thread.

Sarah
patchbay-mcp.dev
```

## Required infrastructure before first use

- `/docs/ai-catalog` route must exist (linked from the public-by-design
  pitch in para 1). Blocked on the probeRemote ai-catalog.json reliability
  check so the docs don't send operators down a dead-end.
- Sender domain unchanged: `Sarah Vogel <sarah@patchbay-mcp.dev>`
- Tags: `[{name: 'campaign', value: 'df-initial-outreach-v2'}]` so Monday
  digest can count v2 responses separately from v1

## No em-dashes rule

Per Sarah's standing rule, no em-dashes in any text sent from
`sarah@patchbay-mcp.dev`. The template above uses hyphens with spaces (` - `)
for separation. Reviewers: flag any ` — ` that drifts in during per-recipient
rendering.
