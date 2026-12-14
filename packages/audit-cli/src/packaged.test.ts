// Installed-package test — packs the compiled artefact, installs it into
// a temporary dir, and runs the real `patchbay-audit` binary from
// node_modules/.bin. The previous entry-guard in cli.ts passed every unit
// test (which invoked cli.ts directly with tsx) while the installed bin
// did nothing, because npm installs the bin as a symlink and the guard
// compared paths without following it. This suite catches that whole
// class of regression.
//
// The suite is slow (it runs the real tsup build on-demand, then does an
// npm install from a local tarball), so it lives in its own file and
// bumps the per-test timeout.

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const PKG_DIR = resolve(__dirname, '..')
const ROOT = resolve(__dirname, '../../..')

const SKIP_PACKAGED = process.env.SKIP_PACKAGED_CLI_TEST === '1'

let tarball = ''
let installDir = ''

const TIMEOUT_MS = 120_000

// Install the packaged tarball ONCE for the whole suite so we pay the npm
// install cost a single time.
beforeAll(() => {
  if (SKIP_PACKAGED) return

  // 1. Build. If dist is already there from a prior `npm run build`,
  // skip; otherwise run the build.
  const distBin = join(PKG_DIR, 'dist', 'bin.js')
  if (!existsSync(distBin)) {
    execFileSync('npm', ['run', 'build', '--workspace', '@patchbay-mcp/audit-cli'], {
      cwd: ROOT,
      stdio: 'inherit',
    })
  }

  // 2. npm pack to produce the tarball.
  const packOut = execFileSync('npm', ['pack', '--json'], {
    cwd: PKG_DIR,
    encoding: 'utf8',
  })
  const entries = JSON.parse(packOut) as Array<{ filename: string }>
  const filename = entries[0]?.filename ?? ''
  if (!filename) throw new Error(`npm pack returned no filename: ${packOut}`)
  tarball = resolve(PKG_DIR, filename)

  // 3. Create a fresh install dir and `npm install` the tarball.
  installDir = mkdtempSync(join(tmpdir(), 'patchbay-audit-installed-'))
  writeFileSync(join(installDir, 'package.json'), JSON.stringify({ name: 'host', private: true }), 'utf8')
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--silent', tarball], {
    cwd: installDir,
    stdio: 'inherit',
  })
}, TIMEOUT_MS)

function pickBin(): string {
  // On POSIX, npm symlinks node_modules/.bin/patchbay-audit → the dist entry.
  // We invoke that symlink directly so the test IS the symlink-path case.
  const bin = join(installDir, 'node_modules', '.bin', 'patchbay-audit')
  if (!existsSync(bin)) {
    throw new Error(`patchbay-audit bin missing after install. node_modules/.bin: ${readdirSync(join(installDir, 'node_modules', '.bin')).join(', ')}`)
  }
  return bin
}

describe.skipIf(SKIP_PACKAGED)('patchbay-audit installed-binary smoke test', () => {
  it('runs, prints version, exits 0 (symlink entry case)', () => {
    const r = spawnSync(pickBin(), ['version'], {
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
      timeout: 10_000,
    })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^patchbay-audit \d+\.\d+\.\d+/)
  })

  it('runs with --version (reviewer bug #3, now from the symlink)', () => {
    const r = spawnSync(pickBin(), ['--version'], { encoding: 'utf8', timeout: 10_000 })
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/^patchbay-audit /)
  })

  it('missing dir under --ci: exits 2 (reviewer: was exit 0 with no output)', () => {
    const r = spawnSync(pickBin(), ['./definitely-does-not-exist-xyz', '--ci'], {
      encoding: 'utf8',
      timeout: 10_000,
    })
    expect(r.status).toBe(2)
    expect(r.stderr).toContain('no such directory')
  })

  it('help prints to stdout', () => {
    const r = spawnSync(pickBin(), ['help'], { encoding: 'utf8', timeout: 10_000 })
    expect(r.status).toBe(0)
    expect(r.stdout).toContain('scan an MCP server')
  })
}, TIMEOUT_MS)

// Teardown: remove the install dir + tarball. Vitest afterAll is per-file
// so an uncaught crash still leaves them, but the paths are inside
// tmpdir() so they are cleaned by the OS sooner or later.
import { afterAll } from 'vitest'
afterAll(() => {
  if (installDir) rmSync(installDir, { recursive: true, force: true })
  if (tarball) rmSync(tarball, { force: true })
})
