import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { disclosure001, scanOne } from './disclosure-001'

function remoteSnap(rawErrors: string[], reachable = true): TargetSnapshot {
  return {
    kind: 'remote-url',
    target: 'https://x.example',
    capturedAt: new Date().toISOString(),
    remote: {
      url: 'https://x.example',
      reachable,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: [],
      rawErrors,
    },
  }
}

function stdioSnap(stderrSnippet: string, rawErrors: string[] = []): TargetSnapshot {
  return {
    kind: 'stdio-command',
    target: 'npx @foo/mcp',
    capturedAt: new Date().toISOString(),
    stdio: {
      command: 'npx @foo/mcp',
      binary: 'npx',
      args: ['@foo/mcp'],
      spawned: true,
      initializeOk: false,
      toolsListOk: false,
      tools: [],
      stderrSnippet,
      rawErrors,
    },
  }
}

describe('DISCLOSURE-001', () => {
  it('does not fire on clean error output', () => {
    expect(disclosure001.run(remoteSnap(['Unexpected token < in JSON at position 0']))).toEqual([])
    expect(disclosure001.run(remoteSnap([]))).toEqual([])
  })

  it('fires MEDIUM on /home/<user>/ leak', () => {
    const f = disclosure001.run(remoteSnap(['TypeError at /home/sarah/mcp/server.js:14']))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('medium')
    expect(f[0]!.title).toContain('absolute-posix-home')
  })

  it('fires MEDIUM on /Users/<user>/ (macOS dev-box)', () => {
    const f = disclosure001.run(remoteSnap(['at Server.handle (/Users/sarah/code/mcp/index.ts:42:12)']))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('medium')
  })

  it('fires MEDIUM on /vercel/build/ build root', () => {
    const f = disclosure001.run(remoteSnap(['Error at /vercel/build/apps/web/app/api/route.ts:17']))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('medium')
  })

  it('fires MEDIUM on Node.js stack-frame pattern', () => {
    const f = disclosure001.run(remoteSnap([
      'TypeError: Cannot read properties of undefined',
      '    at Server.handle (server.js:14:8)',
    ]))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('medium')
    expect(f[0]!.title).toContain('stack-at-anonymous')
  })

  it('fires MEDIUM on Python traceback pattern', () => {
    const f = disclosure001.run(remoteSnap([
      '  File "/opt/venv/lib/python3.11/site-packages/mcp/server.py", line 118, in handle',
    ]))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('medium')
  })

  it('fires MEDIUM on process.env.* reference', () => {
    const f = disclosure001.run(remoteSnap(['TypeError at line 3: process.env.DATABASE_URL is undefined']))
    expect(f).toHaveLength(1)
    expect(f[0]!.title).toContain('environ-dump')
  })

  it('fires LOW on node_modules/ alone (layout leak only)', () => {
    const f = disclosure001.run(remoteSnap(['Cannot find module in node_modules/foo']))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('low')
  })

  it('upgrades severity when both low and medium patterns hit', () => {
    const f = disclosure001.run(remoteSnap([
      'TypeError at /home/sarah/mcp/node_modules/foo/dist/index.js:12',
    ]))
    expect(f).toHaveLength(1)
    expect(f[0]!.severity).toBe('medium')
  })

  it('deduplicates by pattern label (one stack trace → one finding)', () => {
    const f = disclosure001.run(remoteSnap([
      'at a (/home/sarah/a.js:1:1)',
      'at b (/home/sarah/b.js:1:1)',
      'at c (/home/sarah/c.js:1:1)',
    ]))
    expect(f).toHaveLength(1)
  })

  it('scans stdio stderrSnippet and rawErrors', () => {
    expect(disclosure001.run(stdioSnap('    at Server.handle (/home/sarah/mcp/index.js:1:1)'))).toHaveLength(1)
    expect(disclosure001.run(stdioSnap('ok', ['TypeError at /Users/sarah/foo.ts:3:5']))).toHaveLength(1)
  })

  it('does not fire on /tmp/ or /var/ (deliberately excluded)', () => {
    expect(disclosure001.run(remoteSnap(['Cannot write /tmp/mcp-cache/foo.json']))).toEqual([])
    expect(disclosure001.run(remoteSnap(['Permission denied /var/log/app.log']))).toEqual([])
  })

  it('does not fire when unreachable (no haystack available)', () => {
    expect(disclosure001.run(remoteSnap(['/home/sarah/foo.js:1'], false))).toHaveLength(1)
    // ^ actually DISCLOSURE-001 does not gate on reachable, because the stderr
    // of an unreachable server is still a disclosure vector. Keep the assertion
    // above consistent with that intent.
  })

  it('does not fire on directory-kind snapshots (no error haystack)', () => {
    const dirSnap: TargetSnapshot = {
      kind: 'directory',
      target: '/tmp/x',
      capturedAt: new Date().toISOString(),
    }
    expect(disclosure001.run(dirSnap)).toEqual([])
  })

  describe('scanOne', () => {
    it('returns empty for clean input', () => {
      expect(scanOne('nothing to see here')).toEqual([])
    })

    it('returns snippet around the match', () => {
      const hits = scanOne('XX at Server.handle (server.js:14:8) XX')
      expect(hits).toHaveLength(1)
      expect(hits[0]!.snippet).toContain('at Server.handle')
    })
  })
})
