# @patchbay-mcp/audit-cli

`patchbay-audit` scans an MCP server (URL, stdio command, or local source tree) for OAuth 2.1 gaps, poisoning, auth-walled posture and supply-chain findings. Built on `@patchbay-nebius/audit-core` (56 checks, verification tiers).

## Install

```sh
npm i -g @patchbay-mcp/audit-cli
```

## Quick start

```sh
# Remote MCP server
patchbay-audit https://example.com/mcp

# Local source tree
patchbay-audit ./my-server

# stdio MCP server
patchbay-audit --stdio="node ./dist/server.js"

# Browser OAuth first, then audit
patchbay-audit oauth https://example.com/mcp
```

## Authentication

Pass a bearer token or a custom header. Prefer the environment variable to keep the secret out of your shell history:

```sh
export PATCHBAY_AUDIT_TOKEN=sk-live-...
patchbay-audit https://example.com/mcp
```

Flag equivalents: `--auth=<token>` and `--auth-header="X-Api-Key: ..."`.

## CI

```sh
patchbay-audit https://example.com/mcp --ci
```

Exit codes:

| Code | Meaning                                                        |
|------|----------------------------------------------------------------|
| 0    | nothing to report                                              |
| 1    | findings at or above `--fail-on` (or any critical/high w/ `--ci`) |
| 2    | usage error                                                    |
| 3    | server could not be reached under `--ci` — posture unknown     |

`--fail-on=<severity>` picks the threshold (`critical`, `high`, `medium`, `low`, `info`).

## Output

- `--format=terminal` (default) — ANSI, colors auto-detect from TTY.
- `--format=json` — raw report.
- `--format=sarif` — upload to GitHub Code Scanning.
- `--format=markdown` — PR-draft comment.

Write to file: `--out=report.json`. Hide the footer with `--no-cta`.

## Docs

- Landing, grades, cohort stats: https://patchbay-mcp.dev/audit
- Per-check rationale: https://patchbay-mcp.dev/audit/docs/\<check-id\>

## License

MIT
