import { describe, expect, it } from 'vitest'
import {
  checkFlagShape,
  flagValue,
  isUnreachableReport,
  parseAuthHeader,
  pluralize,
  resolveColor,
} from './helpers'

describe('checkFlagShape (reviewer: space-form value flags + unknown flags)', () => {
  it('accepts --auth=<value>', () => {
    expect(checkFlagShape(['--auth=sk-live-xxx', 'https://example.com'])).toEqual([])
  })

  it('flags `--auth secret` (bare value-flag) as missing-value', () => {
    // This is reviewer bug #2: `patchbay audit --auth secret123 https://…`
    // used to audit the directory `./secret123` and leak the token into the
    // output as a path. The new CLI refuses it loudly.
    const issues = checkFlagShape(['--auth', 'secret123', 'https://example.com'])
    expect(issues).toHaveLength(1)
    expect(issues[0]).toEqual({ kind: 'missing-value', flag: '--auth' })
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

  it('leaves short flags (handled by main) alone', () => {
    expect(checkFlagShape(['-h'])).toEqual([])
  })
})

describe('flagValue', () => {
  it('reads --name=<value>', () => {
    expect(flagValue(['--auth=abc', 'target'], '--auth')).toBe('abc')
  })

  it('does NOT read `--name value` (the bug the shape-check catches)', () => {
    expect(flagValue(['--auth', 'abc'], '--auth')).toBeUndefined()
  })

  it('returns undefined when the flag is absent', () => {
    expect(flagValue(['target'], '--auth')).toBeUndefined()
  })
})

describe('resolveColor (reviewer: ANSI codes in redirected output)', () => {
  it('auto: on when stdout is a TTY and NO_COLOR is unset', () => {
    expect(resolveColor('auto', false, { isTTY: true })).toBe(true)
  })

  it('auto: off when stdout is not a TTY', () => {
    // Pipe or redirect: reviewer bug #7, `\x1b[2m…\x1b[0m` landing in a CI log.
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

describe('pluralize (reviewer: "1 findings" grammar)', () => {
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
    const r = parseAuthHeader('bare-token')
    expect(r.ok).toBe(false)
  })

  it('rejects header with empty value', () => {
    const r = parseAuthHeader('X-Api-Key:')
    expect(r.ok).toBe(false)
  })

  it('rejects header with illegal name characters', () => {
    const r = parseAuthHeader('X Api Key: secret')
    expect(r.ok).toBe(false)
  })
})

describe('isUnreachableReport (reviewer: --ci passes on dead URL)', () => {
  it('true when PROBE-001 says the server did not respond', () => {
    expect(
      isUnreachableReport({
        findings: [
          { id: 'PROBE-001', evidence: 'Server did not respond to any request. 3 error(s) captured.' },
        ],
      }),
    ).toBe(true)
  })

  it('true when PROBE-001 says cannot judge auth posture', () => {
    expect(
      isUnreachableReport({
        findings: [
          { id: 'PROBE-001', evidence: 'Server responded but the probe cannot judge auth posture.' },
        ],
      }),
    ).toBe(true)
  })

  it('false when PROBE-001 fires for an auth-walled server (not the same as unreachable)', () => {
    expect(
      isUnreachableReport({
        findings: [
          {
            id: 'PROBE-001',
            evidence:
              'https://example.com requires authentication before any MCP endpoint responds. ' +
              'This is the expected state for a correctly configured OAuth 2.1 server.',
          },
        ],
      }),
    ).toBe(false)
  })

  it('false when there are findings but no PROBE-001', () => {
    expect(
      isUnreachableReport({
        findings: [{ id: 'AUTH-001', evidence: 'Heavy-write tool exposed without auth.' }],
      }),
    ).toBe(false)
  })
})
