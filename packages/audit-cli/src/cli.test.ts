// End-to-end tests for patchbay-audit. These spawn the TypeScript source
// under tsx so the test exercises the real argv-parsing / exit-code paths
// instead of a mock.

import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const CLI = resolve(__dirname, './cli.ts')
const TSX = resolve(__dirname, '../../../node_modules/.bin/tsx')

function run(args: string[], env: NodeJS.ProcessEnv = {}): SpawnSyncReturns<string> {
  return spawnSync(TSX, [CLI, ...args], {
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
      // json renderer emits an object with findings[] regardless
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
})
