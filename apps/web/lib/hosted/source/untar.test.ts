import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { safePath, untar } from './untar'

/** Builds one tar entry by hand so the tests do not depend on a tar library. */
function entry(name: string, body: string | Buffer, type = '0', linkname = ''): Buffer {
  const data = Buffer.isBuffer(body) ? body : Buffer.from(body)
  const h = Buffer.alloc(512)
  h.write(name, 0, 100, 'utf8')
  h.write('0000644\0', 100)
  h.write('0000000\0', 108)
  h.write('0000000\0', 116)
  h.write(data.length.toString(8).padStart(11, '0') + '\0', 124)
  h.write('00000000000\0', 136)
  h.write('        ', 148)
  h.write(type, 156)
  h.write(linkname, 157, 100)
  h.write('ustar\0', 257)
  const pad = Buffer.alloc((512 - (data.length % 512)) % 512)
  return Buffer.concat([h, data, pad])
}
const tgz = (...entries: Buffer[]) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]))
const all = () => true

describe('safePath', () => {
  it('strips the root folder and normalises', () => {
    expect(safePath('acme-repo-abc123/src/index.ts', true)).toBe('src/index.ts')
    expect(safePath('./a//b.ts', false)).toBe('a/b.ts')
  })
  it('refuses traversal, absolute paths, backslashes and NUL', () => {
    expect(safePath('root/../../etc/passwd', true)).toBeNull()
    expect(safePath('/etc/passwd', false)).toBeNull()
    expect(safePath('root\\..\\x', false)).toBeNull()
    expect(safePath('root/a\0b', true)).toBeNull()
    expect(safePath('root/', true)).toBeNull()
  })
})

describe('untar', () => {
  it('returns regular files with the root folder stripped', () => {
    const r = untar(tgz(entry('repo-sha/', '', '5'), entry('repo-sha/src/a.ts', 'export const a = 1'), entry('repo-sha/package.json', '{}')), all)
    expect(r.files.map((f) => f.path)).toEqual(['src/a.ts', 'package.json'])
    expect(r.files[0]?.data.toString()).toBe('export const a = 1')
    expect(r.seen).toBe(2)
  })

  it('skips symlinks and hard links, so nothing can point outside the tree', () => {
    const r = untar(tgz(entry('repo/evil', '', '2', '/etc/passwd'), entry('repo/hard', '', '1', 'repo/evil'), entry('repo/ok.ts', 'x')), all)
    expect(r.files.map((f) => f.path)).toEqual(['ok.ts'])
  })

  it('skips path traversal entries', () => {
    const r = untar(tgz(entry('repo/../../outside.ts', 'x'), entry('repo/in.ts', 'y')), all)
    expect(r.files.map((f) => f.path)).toEqual(['in.ts'])
  })

  it('honours long paths from a pax header', () => {
    const long = 'repo/' + 'deep/'.repeat(30) + 'file.ts'
    const record = `path=${long}\n`
    let len = record.length + 3
    while (`${len} ${record}`.length !== len) len = `${len} ${record}`.length
    const r = untar(tgz(entry('pax_global_header', '52 comment=0123456789012345678901234567890123456789\n', 'g'), entry('PaxHeader', `${len} ${record}`, 'x'), entry('repo/short', 'body')), all)
    expect(r.files[0]?.path).toBe(long.slice('repo/'.length))
  })

  it('keeps only the files the caller wants and skips oversized ones', () => {
    const big = Buffer.alloc(2000, 97)
    const r = untar(tgz(entry('repo/a.ts', 'x'), entry('repo/logo.png', 'x'), entry('repo/big.ts', big)), (p) => p.endsWith('.ts'), {
      maxArchiveBytes: 1024 * 1024, maxFiles: 10, maxFileBytes: 1000, stripRoot: true,
    })
    expect(r.files.map((f) => f.path)).toEqual(['a.ts'])
    expect(r.seen).toBe(3)
  })

  it('stops at the file limit and says so', () => {
    const r = untar(tgz(entry('repo/1.ts', 'x'), entry('repo/2.ts', 'x'), entry('repo/3.ts', 'x')), all, { maxArchiveBytes: 1024 * 1024, maxFiles: 2, maxFileBytes: 1000, stripRoot: true })
    expect(r.files).toHaveLength(2)
    expect(r.truncated).toBe(true)
  })

  it('throws instead of inflating an archive past the size limit', () => {
    const bomb = gzipSync(Buffer.alloc(5 * 1024 * 1024))
    expect(() => untar(bomb, all, { maxArchiveBytes: 1024 * 1024, maxFiles: 10, maxFileBytes: 1000, stripRoot: true })).toThrow()
  })
})
