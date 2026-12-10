import { describe, expect, it } from 'vitest'
import { hasHeavyWriteTools, hasWriteTools, isHeavyWrite, isReadOnlyCatalog, isWrite } from './tool-shapes'

describe('tool-shapes verb-slot heuristic', () => {
  it('find_patch: "patch" is a noun, first token is read → not write', () => {
    expect(isWrite('find_patch')).toBe(false)
    expect(isHeavyWrite('find_patch')).toBe(false)
  })

  it('get_patch / get_upstream_fix / list_patches: read verbs win', () => {
    expect(isHeavyWrite('get_patch')).toBe(false)
    expect(isHeavyWrite('get_upstream_fix')).toBe(false)
    expect(isHeavyWrite('list_patches')).toBe(false)
    expect(isWrite('search_users')).toBe(false)
  })

  it('create_design: first token is write → heavy write', () => {
    expect(isWrite('create_design')).toBe(true)
    expect(isHeavyWrite('create_design')).toBe(true)
  })

  it('pdf_delete_upload: non-read-verb prefix + heavy token in rest → heavy', () => {
    expect(isHeavyWrite('pdf_delete_upload')).toBe(true)
  })

  it('isReadOnlyCatalog accepts verb-first read tools even with write-noun collisions', () => {
    const tools = [
      { name: 'find_patch' },
      { name: 'get_patch' },
      { name: 'get_security_bulletin' },
      { name: 'check_compatibility' },
    ]
    expect(isReadOnlyCatalog(tools)).toBe(true)
  })

  it('isReadOnlyCatalog rejects when a tool really is a writer', () => {
    const tools = [
      { name: 'find_patch' },
      { name: 'create_design' },
    ]
    expect(isReadOnlyCatalog(tools)).toBe(false)
  })

  it('hasWriteTools / hasHeavyWriteTools agree with per-tool verdict', () => {
    const readers = [{ name: 'find_patch' }, { name: 'get_bulletin' }]
    expect(hasWriteTools(readers)).toBe(false)
    expect(hasHeavyWriteTools(readers)).toBe(false)
    const mixed = [{ name: 'find_patch' }, { name: 'delete_design' }]
    expect(hasWriteTools(mixed)).toBe(true)
    expect(hasHeavyWriteTools(mixed)).toBe(true)
  })

  it('upsert/combo names escape the verb-slot shortcut (Fable BLOCK #1)', () => {
    expect(isHeavyWrite('get_or_create_user')).toBe(true)
    expect(isHeavyWrite('find_or_create_project')).toBe(true)
    expect(isHeavyWrite('search_and_destroy')).toBe(true)
    expect(isHeavyWrite('fetch_and_delete_record')).toBe(true)
    expect(isHeavyWrite('list_and_archive_item')).toBe(true)
    expect(isReadOnlyCatalog([{ name: 'get_or_create_user' }])).toBe(false)
    expect(isReadOnlyCatalog([{ name: 'find_patch' }, { name: 'get_or_create_user' }])).toBe(false)
  })
})
