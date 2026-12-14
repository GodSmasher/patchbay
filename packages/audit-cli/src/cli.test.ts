// End-to-end tests for patchbay-audit. These spawn the TypeScript bin
// entry under tsx so the test exercises the real argv-parsing / exit-code
// paths and the same `bin.ts → main()` chain the installed binary runs.
// A separate suite (packaged.test.ts) packs, installs and invokes the
// compiled artefact to catch any symlink / entry-guard regressions.

import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const BIN = resolve(__dirname, './bin.ts')
const TSX = resolve(__dirname, '../../../node_modules/.bin/tsx')

function run(args: string[], env: NodeJS.ProcessEnv = {}): SpawnSyncReturns<string> {
  return spawnSync(TSX, [BIN, ...args], {
    encoding: 'utf8',
    env: { ...process.env, ...env, FORCE_COLOR: '0', NO_COLOR: '1' },
    timeout: 20_000,
  })
}

describe('patchbay-audit CLI', () => {
  it('help: HELP output sells the audit product, not the connector-builder', () => {
    const r = run(['help'])
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('scan an MCP server')
    expect(r.stdout).not.toContain('describe an integration')
    expect(r.stdout).not.toContain('get a tested TypeScript connector')
  })

  it('help: documents PATCHBAY_AUDIT_TOKEN', () => {
    const r = run(['help'])
    expect(r.stdout).toContain('PATCHBAY_AUDIT_TOKEN')
  })

  it('help: audit flags live in the main HELP, not a one-line usage dump', () => {
    const r = run(['help'])
    expect(r.stdout).toContain('--only-tier')
    expect(r.stdout).toContain('--only-verified')
    expect(r.stdout).toContain('--format=terminal|json|sarif|markdown')
  })

  it('version: prints version and exits 0', () => {
    const r = run(['version'])
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^patchbay-audit \d+\.\d+\.\d+\s*$/)
  })

  it('--version flag: does the same (reviewer bug #3)', () => {
    // Reviewer bug: `patchbay --version` used to drop into the connector
    // build pipeline and burn tokens. The audit-cli recognises it instead.
    const r = run(['--version'])
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^patchbay-audit /)
  })

  it('missing dir: exits 2 with "no such directory" (reviewer bug #1)', () => {
    // Reviewer bug: `patchbay audit ./does-not-exist --ci` used to print
    // "all clean" and exit 0, letting a typo'd path pass CI green.
    const r = run(['./definitely-does-not-exist-abc123'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('no such directory')
  })

  it('space-form value flag: exits 2 instead of auditing the value (reviewer bug #2)', () => {
    // Reviewer bug: `--auth secret123 https://…` used to audit the folder
    // ./secret123 and leak the token into the output as a path. The new
    // CLI refuses it and names the right form.
    const r = run(['--auth', 'secret123', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--auth needs a value')
    expect(r.stderr).toContain('--auth=<value>')
    // The token must NOT appear anywhere in output:
    expect(r.stdout + r.stderr).not.toContain('secret123')
  })

  it('bare --out: exits 2 (same bug class)', () => {
    const r = run(['--out', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--out needs a value')
  })

  it('unknown flag: exits 2 (reviewer bug: typo lands in audit silently)', () => {
    const r = run(['--mystery', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('unknown flag: --mystery')
  })

  it('invalid --fail-on: exits 2 with the valid list', () => {
    const r = run(['--fail-on=bogus', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--fail-on must be one of')
  })

  it('invalid --only-tier: exits 2', () => {
    const r = run(['--only-tier=not-a-tier', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--only-tier must be one of')
  })

  it('invalid --color: exits 2', () => {
    const r = run(['--color=blue', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--color must be one of')
  })

  it('invalid --auth-header: exits 2', () => {
    const r = run(['--auth-header=no-colon-here', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--auth-header must be "Name: value"')
  })

  it('empty dir: runs source-scan to completion with exit 0 (sanity)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'patchbay-audit-cli-'))
    try {
      const r = run([tmp, '--format=json'])
      expect(r.status).toBe(0)
      const parsed = JSON.parse(r.stdout) as { findings: unknown[] }
      expect(Array.isArray(parsed.findings)).toBe(true)
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('no args: prints HELP and exits 0', () => {
    const r = run([])
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('patchbay-audit')
  })

  // ===== second review: additional fixes =====

  it('=-typo in a flag: `--fial-on=low` exits 2 (reviewer: same CI bug, rarer form)', () => {
    const r = run(['--fial-on=low', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('unknown flag: --fial-on')
  })

  it('oauth --no-open / --verbose are accepted (reviewer: were "unknown flag")', () => {
    // We cannot complete an OAuth login in a unit test, but the shape
    // check runs before any network. If it passes, the CLI reaches the
    // auditOauth entry which then fails with a login error we can match.
    // Status is 1 (login failed), NOT 2 (usage error).
    const r = run(['oauth', 'https://127.0.0.1:1/mcp', '--no-open', '--verbose'])
    expect(r.status).not.toBe(2)
    expect(r.stderr).not.toContain('unknown flag')
  })

  it('file as target: exits 2 with "not a directory" (reviewer: file counted as clean)', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'patchbay-audit-cli-file-'))
    try {
      const p = join(tmp, 'package.json')
      writeFileSync(p, '{"name":"x"}', 'utf8')
      const r = run([p])
      expect(r.status).toBe(2)
      expect(r.stderr).toContain('is not a directory')
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })

  it('--stdio bad command under --ci: exits 3 (reviewer: --stdio bypassed exit 3)', () => {
    // `true` spawns and exits 0 without speaking MCP — spawned=true but
    // initializeOk=false, which the new reachability check treats as
    // "did not actually speak MCP".
    const r = run(['--stdio=true', '--ci'])
    expect(r.status).toBe(3)
    expect(r.stderr).toContain('stdio process did not speak MCP')
  })

  it('second positional: exits 2 (reviewer: silently dropped)', () => {
    const r = run(['https://a.example', 'https://b.example'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('unexpected extra argument')
  })

  it('--format=json + --sarif together: exits 2 with "format conflict"', () => {
    const r = run(['--format=json', '--sarif', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('format conflict')
  })

  it('`patchbay-audit audit <url>` (muscle memory) gives a clear hint', () => {
    const r = run(['audit', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('no subcommand')
    expect(r.stderr).not.toContain('no such directory')
  })

  it('unknown short flag (-x): exits 2', () => {
    const r = run(['-x', 'https://example.com'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('unknown short flag: -x')
  })

  it('error messages do not print "See help" twice', () => {
    const r = run(['--mystery', 'https://example.com'])
    expect(r.status).toBe(2)
    // Exactly one occurrence of the pointer.
    const matches = r.stderr.match(/patchbay-audit help/g) ?? []
    expect(matches.length).toBe(1)
  })

  it('--help after a target shows help instead of starting a scan', () => {
    const r = run(['https://example.invalid/mcp', '--help'])
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('Usage:')
  })

  it('empty flag value (--auth=): exits 2 instead of auditing without the credential', () => {
    const r = run(['--auth=', 'https://example.invalid/mcp'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('--auth needs a value')
  })

  it('--only-verified with a different --only-tier: exits 2', () => {
    const r = run(['--only-verified', '--only-tier=potential-fp', 'https://example.invalid/mcp'])
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('filter conflict')
  })

  it('--stdio with a command that does not exist under --ci: exits 3 with one line, no stack', () => {
    const r = run(['--stdio=patchbay-definitely-not-a-command-xyz', '--ci'])
    expect(r.status).toBe(3)
    expect(r.stderr).toContain('target was not reached')
    expect(r.stderr).not.toContain('node:events')
  })
})
