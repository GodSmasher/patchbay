import { describe, expect, it } from 'vitest'
import { srcShell001 } from './src-shell-001'
import { dirSnap } from './test-helpers'
import type { ShellExecCallSite } from '../types'

function site(overrides: Partial<ShellExecCallSite>): ShellExecCallSite {
  return {
    path: 'src/tools/git.ts',
    line: 42,
    kind: 'js-exec',
    snippet: 'exec(`git checkout ${args.branch}`)',
    area: 'handler',
    firstArgKind: 'dynamic',
    hasHandlerContextInFile: true,
    taintSource: 'args',
    allTaintSources: ['args'],
    ...overrides,
  }
}

describe('srcShell001', () => {
  it('critical on a handler-context dynamic sink', () => {
    const snap = dirSnap({ shellExecCallSites: [site({})] })
    const out = srcShell001.run(snap)
    expect(out).toHaveLength(1)
    expect(out[0]!.severity).toBe('critical')
    expect(out[0]!.id).toBe('SRC-SHELL-001')
    expect(out[0]!.evidence).toContain('`args`')
  })

  it('low (build) on a scripts/release.js hit', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          path: 'scripts/release.js',
          area: 'build',
          hasHandlerContextInFile: false,
          snippet: 'execSync(`git tag v${version}`)',
          taintSource: 'version',
          allTaintSources: ['version'],
        }),
      ],
    })
    const out = srcShell001.run(snap)
    expect(out[0]!.severity).toBe('low')
  })

  it('nothing on a literal first arg (execFile with argv list, not a sink)', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          firstArgKind: 'literal',
          snippet: "execFile('/usr/local/bin/ffmpeg', [...])",
        }),
      ],
    })
    expect(srcShell001.run(snap)).toEqual([])
  })

  it('low (every taint source is a module constant) in handler file', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          snippet: 'exec(`${GIT_BIN} fetch`)',
          taintSource: 'GIT_BIN',
          allTaintSources: ['GIT_BIN'],
        }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.severity).toBe('low')
  })

  it('does NOT downgrade when one of two taints is dynamic', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          snippet: 'exec(`${args.cmd} > ${LOG_DIR}/out.txt`)',
          taintSource: 'args',
          allTaintSources: ['args', 'LOG_DIR'],
        }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.severity).toBe('critical')
  })

  it('does NOT treat JSON.stringify(args) as a constant', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          snippet: 'exec(`curl -d ${JSON.stringify(args)} http://x`)',
          taintSource: 'JSON',
          allTaintSources: ['JSON'],
        }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.severity).toBe('critical')
  })

  it('does NOT treat args.FILE_PATH as a constant (member access, not module const)', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          snippet: "exec('cat ' + args.FILE_PATH)",
          taintSource: 'args.FILE_PATH',
          allTaintSources: ['args.FILE_PATH'],
        }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.severity).toBe('critical')
  })

  it('high (not critical) when a sanitizer wraps the dynamic value', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          kind: 'py-subprocess',
          snippet: 'subprocess.run(f"ls {shlex.quote(path)}", shell=True)',
          hasSanitizer: true,
          taintSource: 'shlex',
          allTaintSources: ['shlex', 'path'],
        }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.severity).toBe('high')
  })

  it('medium on a dynamic site in non-handler file (library util)', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({
          path: 'src/util/cmd.ts',
          area: 'other',
          hasHandlerContextInFile: false,
        }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.severity).toBe('medium')
  })

  it('aggregates multiple sites in same file into ONE finding', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({ line: 10 }),
        site({ line: 20, snippet: 'exec(`git log ${range}`)', taintSource: 'range', allTaintSources: ['range'] }),
        site({ line: 30, snippet: 'exec(`git diff ${rev}`)', taintSource: 'rev', allTaintSources: ['rev'] }),
      ],
    })
    const out = srcShell001.run(snap)
    expect(out).toHaveLength(1)
    expect(out[0]!.title).toContain('(3 sites)')
  })

  it('uses correct kind label (not "child_process.exec" for execFile)', () => {
    const snap = dirSnap({
      shellExecCallSites: [
        site({ kind: 'js-spawn-shell', snippet: "spawn('sh', ['-c', cmd])" }),
      ],
    })
    expect(srcShell001.run(snap)[0]!.title).toContain('spawn with shell')
  })

  it('does not fire on a remote-url snapshot', () => {
    const snap = dirSnap({ shellExecCallSites: [site({})] })
    const remote = { ...snap, kind: 'remote-url' as const }
    expect(srcShell001.run(remote)).toEqual([])
  })
})
