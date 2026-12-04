import { describe, expect, it } from 'vitest'
import { srcShell001 } from './src-shell-001'
import { dirSnap } from './test-helpers'

describe('srcShell001', () => {
  it('fires critical on a js-exec with argument-derived interpolation', () => {
    const snap = dirSnap({
      shellExecCallSites: [{
        path: 'src/tools/git.ts',
        line: 42,
        kind: 'js-exec',
        snippet: 'exec(`git checkout ${args.branch}`)',
        taintSource: 'args',
      }],
    })
    const out = srcShell001.run(snap)
    expect(out).toHaveLength(1)
    expect(out[0]!.severity).toBe('critical')
    expect(out[0]!.id).toBe('SRC-SHELL-001')
    expect(out[0]!.evidence).toContain('`args`')
  })

  it('downgrades to medium when taintSource looks like a module constant', () => {
    const snap = dirSnap({
      shellExecCallSites: [{
        path: 'src/bootstrap.ts',
        line: 7,
        kind: 'js-exec',
        snippet: 'exec(`${GIT_BIN} fetch`)',
        taintSource: 'GIT_BIN',
      }],
    })
    const out = srcShell001.run(snap)
    expect(out[0]!.severity).toBe('medium')
  })

  it('fires on python subprocess shell=True', () => {
    const snap = dirSnap({
      shellExecCallSites: [{
        path: 'server.py',
        line: 18,
        kind: 'py-subprocess',
        snippet: 'subprocess.run(f"rm -rf {dir}", shell=True)',
        taintSource: 'dir',
      }],
    })
    const out = srcShell001.run(snap)
    expect(out).toHaveLength(1)
    expect(out[0]!.severity).toBe('critical')
    expect(out[0]!.fix).toContain('subprocess.run([')
  })

  it('does not fire on a remote-url snapshot', () => {
    const snap = dirSnap({})
    const remote = { ...snap, kind: 'remote-url' as const }
    expect(srcShell001.run(remote)).toEqual([])
  })

  it('does not fire when shellExecCallSites is empty / unset', () => {
    expect(srcShell001.run(dirSnap({}))).toEqual([])
  })
})
