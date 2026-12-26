import { describe, expect, it } from 'vitest'
import type { RemoteProbe, Severity, StdioProbe, TargetSnapshot } from '../types'
import {
  gradeColor, isUnknownReachability, letterGrade, overallGrade, score, scoredCounts, scoreFindings, scoreReport, WEIGHTS,
} from './score'

function summary(partial: Partial<Record<Severity, number>>): Record<Severity, number> {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0, ...partial }
}

function remoteSnapshot(remote: Partial<RemoteProbe> | undefined, target = 'https://example.com'): TargetSnapshot {
  return {
    kind: 'remote-url',
    target,
    capturedAt: '2026-12-13T00:00:00Z',
    remote: remote && {
      url: target,
      reachable: false,
      usesTls: true,
      transport: 'unknown',
      initializeOk: false,
      toolsListOk: false,
      authRequired: false,
      tools: [],
      rawErrors: [],
      ...remote,
    } as RemoteProbe,
  }
}

function stdioSnapshot(stdio: Partial<StdioProbe> | undefined): TargetSnapshot {
  return {
    kind: 'stdio-command',
    target: 'npx -y @foo/mcp',
    capturedAt: '2026-12-13T00:00:00Z',
    stdio: stdio && {
      command: 'npx -y @foo/mcp',
      binary: 'npx',
      args: ['-y', '@foo/mcp'],
      spawned: true,
      initializeOk: false,
      toolsListOk: false,
      tools: [],
      rawErrors: [],
      ...stdio,
    } as StdioProbe,
  }
}

describe('score', () => {
  it('returns 100 for an all-clean report', () => {
    expect(score(summary({}))).toBe(100)
  })

  it('info findings do not reduce the score', () => {
    expect(score(summary({ info: 10 }))).toBe(100)
  })

  it('one critical deducts 30 points', () => {
    expect(score(summary({ critical: 1 }))).toBe(100 - WEIGHTS.critical)
  })

  it('two criticals deduct 60 points', () => {
    expect(score(summary({ critical: 2 }))).toBe(100 - 2 * WEIGHTS.critical)
  })

  it('three criticals deduct 90 points, not below 0', () => {
    expect(score(summary({ critical: 3 }))).toBe(10)
  })

  it('four criticals clamp to 0', () => {
    expect(score(summary({ critical: 4 }))).toBe(0)
  })

  it('mixed findings sum their weights', () => {
    const s = summary({ critical: 1, high: 2, medium: 3, low: 5 })
    const expected = 100 - (30 + 30 + 15 + 5)
    expect(score(s)).toBe(expected)
  })

  it('low findings barely move the grade', () => {
    expect(score(summary({ low: 5 }))).toBe(95)
  })
})

describe('letterGrade', () => {
  it('95+ is A+', () => {
    expect(letterGrade(100)).toBe('A+')
    expect(letterGrade(95)).toBe('A+')
  })
  it('85-94 is A', () => {
    expect(letterGrade(94)).toBe('A')
    expect(letterGrade(85)).toBe('A')
  })
  it('75-84 is B', () => {
    expect(letterGrade(84)).toBe('B')
    expect(letterGrade(75)).toBe('B')
  })
  it('60-74 is C', () => {
    expect(letterGrade(74)).toBe('C')
    expect(letterGrade(60)).toBe('C')
  })
  it('40-59 is D', () => {
    expect(letterGrade(59)).toBe('D')
    expect(letterGrade(40)).toBe('D')
  })
  it('below 40 is F', () => {
    expect(letterGrade(39)).toBe('F')
    expect(letterGrade(0)).toBe('F')
  })
})

describe('end-to-end grade mapping', () => {
  it('clean server -> A+', () => {
    expect(letterGrade(score(summary({})))).toBe('A+')
  })
  it('one critical -> C (70 points)', () => {
    expect(letterGrade(score(summary({ critical: 1 })))).toBe('C')
  })
  it('two criticals -> D (40 points)', () => {
    expect(letterGrade(score(summary({ critical: 2 })))).toBe('D')
  })
  it('three criticals -> F', () => {
    expect(letterGrade(score(summary({ critical: 3 })))).toBe('F')
  })
  it('one medium only -> A+ still (barely scratches)', () => {
    expect(letterGrade(score(summary({ medium: 1 })))).toBe('A+')
  })
})

describe('gradeColor', () => {
  it('returns a hex colour for every grade, including unknown', () => {
    const grades = ['A+', 'A', 'B', 'C', 'D', 'F', 'unknown'] as const
    for (const g of grades) {
      expect(gradeColor(g)).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })

  it('A+ and A are both green', () => {
    expect(gradeColor('A+')).toMatch(/^#1/)
    expect(gradeColor('A')).toMatch(/^#2/)
  })

  it('F is red', () => {
    expect(gradeColor('F').toLowerCase()).toContain('dc2626')
  })

  it('unknown is a neutral grey', () => {
    expect(gradeColor('unknown').toLowerCase()).toBe('#737373')
  })
})

describe('isUnknownReachability', () => {
  it('remote-url with reachable=false is unknown', () => {
    expect(isUnknownReachability(remoteSnapshot({ reachable: false }))).toBe(true)
  })

  it('remote-url with no remote probe at all is unknown', () => {
    expect(isUnknownReachability(remoteSnapshot(undefined))).toBe(true)
  })

  it('remote-url with reachable=true is known', () => {
    expect(isUnknownReachability(remoteSnapshot({ reachable: true }))).toBe(false)
  })

  it('stdio-command with no stdio probe is unknown', () => {
    expect(isUnknownReachability(stdioSnapshot(undefined))).toBe(true)
  })

  it('stdio-command that never initialised AND never listed tools is unknown', () => {
    expect(
      isUnknownReachability(stdioSnapshot({ initializeOk: false, toolsListOk: false })),
    ).toBe(true)
  })

  it('stdio-command that initialised ok is known even without tools/list', () => {
    expect(
      isUnknownReachability(stdioSnapshot({ initializeOk: true, toolsListOk: false })),
    ).toBe(false)
  })

  it('directory target is always known', () => {
    const snap: TargetSnapshot = {
      kind: 'directory',
      target: '/srv/mcp',
      capturedAt: '2026-12-13T00:00:00Z',
    }
    expect(isUnknownReachability(snap)).toBe(false)
  })
})

describe('overallGrade', () => {
  it('non-reachable remote with zero findings is unknown, NOT A+', () => {
    // This is the 163-A+-phantom bug the full-registry grade sweep
    // surfaced: targets whose probe gave up produced empty summaries
    // which collapsed to score=100 → A+. Must now be 'unknown'.
    expect(overallGrade(remoteSnapshot({ reachable: false }), summary({}))).toBe('unknown')
  })

  it('reachable remote with zero findings is A+', () => {
    expect(overallGrade(remoteSnapshot({ reachable: true }), summary({}))).toBe('A+')
  })

  it('reachable remote with one critical is C', () => {
    expect(overallGrade(remoteSnapshot({ reachable: true }), summary({ critical: 1 }))).toBe('C')
  })

  it('non-reachable remote stays unknown even if a source-only probe fired a critical', () => {
    // When the HTTP probe fails but a sibling source scan still emits
    // findings (e.g. SRC-SHELL-001 from a submitted directory), the
    // remote snapshot alone should not be used as an evidence basis.
    // Live /scan combines signals downstream; here we only guard the
    // remote-only case the sweep hit.
    expect(
      overallGrade(remoteSnapshot({ reachable: false }), summary({ critical: 1 })),
    ).toBe('unknown')
  })

  it('stdio that initialised with one high is A', () => {
    expect(
      overallGrade(stdioSnapshot({ initializeOk: true, toolsListOk: true }), summary({ high: 1 })),
    ).toBe('A')
  })

  it('stdio that failed to spawn with zero findings is unknown', () => {
    expect(
      overallGrade(stdioSnapshot({ spawned: false, initializeOk: false, toolsListOk: false }), summary({})),
    ).toBe('unknown')
  })
})

describe('scoreFindings: each check is charged once', () => {
  const f = (id: string, severity: Severity) => ({ id, severity })

  it('charges the most severe finding of a check and ignores the rest', () => {
    // One poisoned description that matches a high and a medium pattern.
    expect(scoreFindings([f('POISONING-001', 'high'), f('POISONING-001', 'medium')])).toBe(85)
    expect(scoreFindings([f('POISONING-001', 'medium'), f('POISONING-001', 'high')])).toBe(85)
  })

  it('does not let one repeated finding sink a server', () => {
    const shadowed = Array.from({ length: 14 }, () => f('SHADOW-001', 'medium'))
    expect(score({ critical: 0, high: 0, medium: 14, low: 0, info: 0 })).toBe(30)
    expect(scoreFindings(shadowed)).toBe(95)
  })

  it('still adds up different checks', () => {
    expect(scoreFindings([f('AUTH-001', 'critical'), f('AUDIT-001', 'medium'), f('RATE-001', 'low')])).toBe(64)
  })

  it('treats sub-ids as separate checks', () => {
    expect(scoreFindings([f('HEADERS-001.2', 'medium'), f('HEADERS-001.4', 'medium')])).toBe(90)
  })

  it('ignores info findings and floors at 0', () => {
    expect(scoreFindings([f('AUTH-001', 'info')])).toBe(100)
    expect(scoreFindings(['A', 'B', 'C', 'D'].map((id) => f(id, 'critical')))).toBe(0)
    expect(scoreFindings([])).toBe(100)
  })

  it('scoredCounts agrees with scoreFindings', () => {
    const findings = [f('POISONING-001', 'high'), f('POISONING-001', 'medium'), f('RATE-001', 'low'), f('RATE-001', 'low')]
    expect(scoredCounts(findings)).toEqual({ critical: 0, high: 1, medium: 0, low: 1, info: 0 })
    expect(score(scoredCounts(findings))).toBe(scoreFindings(findings))
  })

  it('scoreReport uses findings when present and the summary otherwise', () => {
    const sum = { critical: 0, high: 1, medium: 1, low: 0, info: 0 }
    expect(scoreReport({ summary: sum, findings: [f('POISONING-001', 'high'), f('POISONING-001', 'medium')] })).toBe(85)
    expect(scoreReport({ summary: sum })).toBe(80)
  })

  it('overallGrade takes findings as a third argument', () => {
    const snap = remoteSnapshot({ reachable: true })
    const sum = { critical: 0, high: 0, medium: 14, low: 0, info: 0 }
    expect(overallGrade(snap, sum)).toBe('F')
    expect(overallGrade(snap, sum, Array.from({ length: 14 }, () => f('SHADOW-001', 'medium')))).toBe('A+')
  })
})
