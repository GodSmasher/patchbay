import { gunzipSync } from 'node:zlib'

/**
 * Reads a .tar.gz of a repository from memory, without ever touching the
 * file system and without trusting anything in it.
 *
 * What it refuses, by design:
 *   - symlinks, hard links, devices and every other non-regular entry
 *   - absolute paths, `..` segments, backslashes and NUL bytes in a path
 *   - more files or bytes than the limits allow (a "tar bomb")
 * Only files the caller asks for (`want`) are kept, so a huge repository
 * costs little: everything else is skipped without being copied.
 *
 * Pure (no I/O), unit-tested in untar.test.ts.
 */

export interface TarFile {
  path: string
  data: Buffer
}

export interface UntarLimits {
  /** Uncompressed size of the whole archive. */
  maxArchiveBytes: number
  maxFiles: number
  maxFileBytes: number
  /** Drop the first path segment (GitHub wraps a repo in `owner-repo-sha/`). */
  stripRoot: boolean
}

export interface UntarResult {
  files: TarFile[]
  /** Regular files seen in the archive, kept or not. */
  seen: number
  /** True when a limit stopped us before the end of the archive. */
  truncated: boolean
}

export const DEFAULT_LIMITS: UntarLimits = {
  maxArchiveBytes: 200 * 1024 * 1024,
  maxFiles: 4000,
  maxFileBytes: 1024 * 1024,
  stripRoot: true,
}

function cstring(buf: Buffer, start: number, end: number): string {
  let i = start
  while (i < end && buf[i] !== 0) i++
  return buf.toString('utf8', start, i)
}

/** A safe relative path, or null when the entry must be skipped. */
export function safePath(raw: string, stripRoot: boolean): string | null {
  if (!raw || raw.includes('\0') || raw.includes('\\') || raw.startsWith('/')) return null
  const parts = raw.split('/').filter((p) => p !== '' && p !== '.')
  if (parts.some((p) => p === '..')) return null
  if (stripRoot) parts.shift()
  if (parts.length === 0) return null
  return parts.join('/')
}

function paxPath(data: Buffer): string | null {
  // Records look like "<length> <key>=<value>\n".
  const text = data.toString('utf8')
  let i = 0
  while (i < text.length) {
    const space = text.indexOf(' ', i)
    if (space < 0) break
    const len = Number(text.slice(i, space))
    if (!Number.isFinite(len) || len <= 0) break
    const record = text.slice(space + 1, i + len - 1)
    const eq = record.indexOf('=')
    if (eq > 0 && record.slice(0, eq) === 'path') return record.slice(eq + 1)
    i += len
  }
  return null
}

export function untar(gz: Buffer, want: (path: string) => boolean, limits: UntarLimits = DEFAULT_LIMITS): UntarResult {
  // maxOutputLength makes gunzip throw instead of inflating a bomb.
  const buf = gunzipSync(gz, { maxOutputLength: limits.maxArchiveBytes })
  const files: TarFile[] = []
  let seen = 0
  let truncated = false
  let override: string | null = null
  let offset = 0

  while (offset + 512 <= buf.length) {
    const header = buf.subarray(offset, offset + 512)
    if (header.every((b) => b === 0)) break
    const size = parseInt(cstring(buf, offset + 124, offset + 136).trim() || '0', 8)
    if (!Number.isFinite(size) || size < 0) break
    const type = String.fromCharCode(header[156] ?? 0)
    const name = cstring(header, 0, 100)
    const prefix = cstring(header, 345, 500)
    const dataStart = offset + 512
    const dataEnd = dataStart + size
    if (dataEnd > buf.length) break
    offset = dataStart + Math.ceil(size / 512) * 512

    if (type === 'x' || type === 'L') {
      // Long name for the NEXT entry: pax extended header or GNU long name.
      const data = buf.subarray(dataStart, dataEnd)
      override = type === 'x' ? paxPath(data) : cstring(data, 0, data.length)
      continue
    }
    if (type === 'g') continue // global pax header (GitHub stores the commit id here)

    const raw: string = override ?? (prefix ? `${prefix}/${name}` : name)
    override = null

    // '0' and NUL are regular files. Links, devices, fifos, directories: skipped.
    if (type !== '0' && type !== '\0') continue
    seen++
    const path = safePath(raw, limits.stripRoot)
    if (!path || size > limits.maxFileBytes || !want(path)) continue
    if (files.length >= limits.maxFiles) {
      truncated = true
      break
    }
    files.push({ path, data: Buffer.from(buf.subarray(dataStart, dataEnd)) })
  }
  return { files, seen, truncated }
}
