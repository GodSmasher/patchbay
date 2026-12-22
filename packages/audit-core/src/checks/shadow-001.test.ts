import { describe, expect, it } from 'vitest'
import type { TargetSnapshot, ToolDescriptor } from '../types'
import { shadow001 } from './shadow-001'

function snap(tools: ToolDescriptor[], reachable = true): TargetSnapshot {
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
      tools,
      rawErrors: [],
    },
  }
}

const tool = (name: string): ToolDescriptor => ({ name, description: '', inputSchema: {} })

describe('SHADOW-001', () => {
  it('does not fire on unreachable servers', () => {
    expect(shadow001.run(snap([tool('read_file'), tool('readFile')], false))).toEqual([])
  })

  it('does not fire when tools list is empty', () => {
    expect(shadow001.run(snap([]))).toEqual([])
  })

  it('does not fire when tools list has only one entry', () => {
    expect(shadow001.run(snap([tool('read_file')]))).toEqual([])
  })

  it('does not fire when every name is unique after normalisation', () => {
    expect(
      shadow001.run(
        snap([tool('read_file'), tool('write_file'), tool('delete_file'), tool('list_files')]),
      ),
    ).toEqual([])
  })

  it('fires medium on snake_case + camelCase collision (read-shaped)', () => {
    const r = shadow001.run(snap([tool('read_file'), tool('readFile')]))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('medium')
    expect(r[0]!.confidence).toBe('high')
    expect(r[0]!.evidence).toContain('`readfile`')
    expect(r[0]!.evidence).toContain('`read_file`')
    expect(r[0]!.evidence).toContain('`readFile`')
    expect(r[0]!.fix).toContain('snake_case')
  })

  it('fires high when at least one colliding name is heavy-write', () => {
    const r = shadow001.run(snap([tool('delete_user'), tool('deleteUser')]))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('high')
    expect(r[0]!.evidence).toContain('heavy-write')
  })

  it('catches four-way casing collision as one finding', () => {
    const r = shadow001.run(
      snap([tool('read_file'), tool('readFile'), tool('read-file'), tool('ReadFile')]),
    )
    expect(r).toHaveLength(1)
    expect(r[0]!.evidence).toContain('4 tools')
    expect(r[0]!.evidence).toContain('read_file')
    expect(r[0]!.evidence).toContain('ReadFile')
  })

  it('produces one finding per collision group, not per pair', () => {
    const r = shadow001.run(
      snap([
        tool('read_file'),
        tool('readFile'),
        tool('write_file'),
        tool('writeFile'),
      ]),
    )
    expect(r).toHaveLength(2)
    const keys = r.map((f) => f.evidence.match(/key `([^`]+)`/)?.[1])
    expect(new Set(keys)).toEqual(new Set(['readfile', 'writefile']))
  })

  it('treats dot and space as separators too', () => {
    const r = shadow001.run(snap([tool('send.email'), tool('send_email'), tool('Send Email')]))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('high')
  })

  it('does not fire when exactly the same raw name appears twice (duplicate, not a collision we can call out)', () => {
    // Two identical raw names collapse to one distinct entry, so there is
    // no "collision" in the sense of two SPELLINGS of the same key. A
    // literal duplicate is a server-side tool-list bug of a different
    // kind; not SHADOW-001's job.
    const r = shadow001.run(snap([tool('read_file'), tool('read_file')]))
    expect(r).toEqual([])
  })

  it('does not fire on directory snapshots', () => {
    expect(shadow001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('skips tools with empty or non-string names', () => {
    const r = shadow001.run(
      snap([
        tool('read_file'),
        { name: '', description: '', inputSchema: {} },
        tool('readFile'),
      ]),
    )
    expect(r).toHaveLength(1)
  })

  it('docs URL points to the right slug', () => {
    const r = shadow001.run(snap([tool('delete_user'), tool('deleteUser')]))
    expect(r[0]!.docsUrl).toContain('shadow-001')
  })
})
