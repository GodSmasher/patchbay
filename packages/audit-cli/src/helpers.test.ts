import { describe, expect, it } from 'vitest'
import type { AuditReport } from '@patchbay-nebius/audit-core'
import {
  checkFlagShape,
  flagValue,
  isTargetUnreachable,
  parseAuthHeader,
  pluralize,
  resolveColor,
} from './helpers'

describe('checkFlagShape (reviewer: space-form value flags + unknown flags + =-typos)', () => {
  it('accepts --auth=<value>', () => {
    expect(checkFlagShape(['--auth=sk-live-xxx', 'https://example.com'])).toEqual([])
  })

  it('flags `--auth secret` (bare value-flag) as missing-value', () => {
    const issues = checkFlagShape(['--auth', 'secret123', 'https://example.com'])
    expect(issues).toHaveLength(1)
    expect(issues[0]).toEqual({ kind: 'missing-value', flag: '--auth' })
  })

  it('flags an empty value (--auth= from an unset shell variable) as missing-value', () => {
    expect(checkFlagShape(['--auth=', 'https://example.com'])).toEqual([{ kind: 'missing-value', flag: '--auth' }])
    expect(checkFlagShape(['--auth=x', 'https://example.com'])).toEqual([])
  })

  it('flags bare --out as missing-value', () => {
    const issues = checkFlagShape(['--out', 'https://example.com'])
    expect(issues).toEqual([{ kind: 'missing-value', flag: '--out' }])
  })

  it('accepts standalone boolean flags', () => {
    expect(checkFlagShape(['--ci', '--publish', 'https://example.com'])).toEqual([])
  })

  it('rejects unknown long flags instead of silently dropping them', () => {
    const issues = checkFlagShape(['--mystery', 'https://example.com'])
    expect(issues).toEqual([{ kind: 'unknown-flag', flag: '--mystery' }])
  })

  it('rejects an unknown name even when written with = (reviewer: --fial-on=low)', () => {
    // Second review bug: the earlier shape-check skipped anything with =,
    // so `--fial-on=low` slipped through and --ci exited 0.
    const issues = checkFlagShape(['--fial-on=low', 'https://example.com'])
    expect(issues).toEqual([{ kind: 'unknown-flag', flag: '--fial-on' }])
  })

  it('rejects a bool flag written with =value (--ci=yes)', () => {
    const issues = checkFlagShape(['--ci=yes', 'https://example.com'])
    expect(issues).toEqual([{ kind: 'unknown-flag', flag: '--ci' }])
  })

  it('accepts the oauth subcommand flags (reviewer: --no-open / --verbose were rejected)', () => {
    expect(
      checkFlagShape([
        '--client-id=abc',
        '--scope=read',
        '--timeout=30',
        '--no-open',
        '--verbose',
        'https://example.com',
      ]),
    ).toEqual([])
  })

  it('rejects an unknown short flag (-x)', () => {
    expect(checkFlagShape(['-x', 'https://example.com'])).toEqual([
      { kind: 'unknown-short-flag', flag: '-x' },
    ])
  })

  it('leaves -h alone (explicitly handled)', () => {
    expect(checkFlagShape(['-h'])).toEqual([])
  })

  it('leaves `--` positional separator alone', () => {
    expect(checkFlagShape(['--', 'https://example.com'])).toEqual([])
  })
})

describe('flagValue', () => {
  it('reads --name=<value>', () => {
    expect(flagValue(['--auth=abc', 'target'], '--auth')).toBe('abc')
  })

  it('does NOT read `--name value` (shape-check catches it instead)', () => {
    expect(flagValue(['--auth', 'abc'], '--auth')).toBeUndefined()
  })

  it('returns undefined when the flag is absent', () => {
    expect(flagValue(['target'], '--auth')).toBeUndefined()
  })
})

describe('resolveColor', () => {
  it('auto: on when stdout is a TTY and NO_COLOR is unset', () => {
    expect(resolveColor('auto', false, { isTTY: true })).toBe(true)
  })

  it('auto: off when stdout is not a TTY', () => {
    expect(resolveColor('auto', false, { isTTY: false })).toBe(false)
  })

  it('auto: off when NO_COLOR is set, even on a TTY', () => {
    expect(resolveColor('auto', false, { isTTY: true, noColor: '1' })).toBe(false)
  })

  it('auto: off when --out is set (writing to a file)', () => {
    expect(resolveColor('auto', true, { isTTY: true })).toBe(false)
  })

  it('always: on regardless', () => {
    expect(resolveColor('always', true, { isTTY: false, noColor: '1' })).toBe(true)
  })

  it('never: off regardless', () => {
    expect(resolveColor('never', false, { isTTY: true })).toBe(false)
  })
})

describe('pluralize', () => {
  it('singular for 1', () => {
    expect(pluralize(1, 'finding')).toBe('1 finding')
  })

  it('plural for 0', () => {
    expect(pluralize(0, 'finding')).toBe('0 findings')
  })

  it('plural for N > 1', () => {
    expect(pluralize(7, 'finding')).toBe('7 findings')
  })
})

describe('parseAuthHeader', () => {
  it('parses "X-Api-Key: secret"', () => {
    const r = parseAuthHeader('X-Api-Key: secret')
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.name).toBe('X-Api-Key')
      expect(r.value).toBe('secret')
    }
  })

  it('rejects header with no colon', () => {
    expect(parseAuthHeader('bare-token').ok).toBe(false)
  })

  it('rejects header with empty value', () => {
    expect(parseAuthHeader('X-Api-Key:').ok).toBe(false)
  })

  it('rejects header with illegal name characters', () => {
    expect(parseAuthHeader('X Api Key: secret').ok).toBe(false)
  })
})

describe('isTargetUnreachable (reviewer: anchor on snapshot, not PROBE-001 wording)', () => {
  const base: AuditReport = {
    target: 'https://example.com',
    kind: 'remote-url',
    findings: [],
    summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
    durationMs: 10,
    capturedAt: new Date().toISOString(),
    snapshot: {
      kind: 'remote-url',
      target: 'https://example.com',
      capturedAt: new Date().toISOString(),
      remote: {
        url: 'https://example.com',
        reachable: false,
        usesTls: true,
        transport: 'unknown',
        initializeOk: false,
        toolsListOk: false,
        authRequired: false,
        tools: [],
        rawErrors: [],
      } as never,
    },
  }

  it('remote: true when snapshot.remote.reachable is false', () => {
    expect(isTargetUnreachable(base)).toBe(true)
  })

  it('remote: false when snapshot.remote.reachable is true', () => {
    const r: AuditReport = {
      ...base,
      snapshot: {
        ...base.snapshot,
        remote: { ...(base.snapshot.remote as object), reachable: true } as never,
      },
    }
    expect(isTargetUnreachable(r)).toBe(false)
  })

  it('stdio: true when the child did not spawn', () => {
    const r: AuditReport = {
      ...base,
      kind: 'stdio-command',
      snapshot: {
        kind: 'stdio-command',
        target: 'node bogus.js',
        capturedAt: new Date().toISOString(),
        stdio: {
          command: 'node bogus.js',
          binary: 'node',
          args: ['bogus.js'],
          spawned: false,
          initializeOk: false,
          toolsListOk: false,
          tools: [],
          rawErrors: [],
        } as never,
      },
    }
    expect(isTargetUnreachable(r)).toBe(true)
  })

  it('stdio: true when the child spawned but never spoke MCP', () => {
    const r: AuditReport = {
      ...base,
      kind: 'stdio-command',
      snapshot: {
        kind: 'stdio-command',
        target: 'cat',
        capturedAt: new Date().toISOString(),
        stdio: {
          command: 'cat',
          binary: 'cat',
          args: [],
          spawned: true,
          initializeOk: false,
          toolsListOk: false,
          tools: [],
          rawErrors: [],
        } as never,
      },
    }
    expect(isTargetUnreachable(r)).toBe(true)
  })

  it('stdio: false when initialize succeeded', () => {
    const r: AuditReport = {
      ...base,
      kind: 'stdio-command',
      snapshot: {
        kind: 'stdio-command',
        target: 'npx some-mcp',
        capturedAt: new Date().toISOString(),
        stdio: {
          command: 'npx some-mcp',
          binary: 'npx',
          args: ['some-mcp'],
          spawned: true,
          initializeOk: true,
          toolsListOk: true,
          tools: [],
          rawErrors: [],
        } as never,
      },
    }
    expect(isTargetUnreachable(r)).toBe(false)
  })

  it('directory: never flagged as unreachable', () => {
    const r: AuditReport = {
      ...base,
      kind: 'directory',
      snapshot: {
        kind: 'directory',
        target: '/tmp/x',
        capturedAt: new Date().toISOString(),
        directory: {
          root: '/tmp/x',
          files: [],
          secretHits: [],
          envVarsUsed: [],
          secretEnvVarsUsed: [],
          hasRefreshTokenPath: false,
        } as never,
      },
    }
    expect(isTargetUnreachable(r)).toBe(false)
  })
})
