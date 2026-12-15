import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probeDirectory } from './directory'
import { BUILD_PATH_RE } from './shell-detect'

describe('BUILD_PATH_RE — code a tool call cannot reach', () => {
  it('matches the tooling paths found in the 17-repo run', () => {
    for (const p of [
      'packages/cli/src/lib/wizard/utils/bash.ts',
      'packages/cli/script/ensure-generated.mjs',
      'packages/mongodb-mcp-server/scripts/createMcpb.ts',
      'packages/scripts/src/sbomReport/dependencies.ts',
      'packages/setup/src/aiTool.ts',
      'packages/codemod/src/bin/batchTest.ts',
      'src/cloudwatch-applicationsignals-mcp-server/evals/core/validator.py',
      'setup-claude-server.js',
      'uninstall-claude-server.js',
      'track-installation.js',
      'scripts/release.js',
      '.github/workflows/build.js',
      'postinstall.mjs',
      'setup.py',
      'packages\\cli\\src\\upgrade.ts',
    ]) expect(BUILD_PATH_RE.test(p), p).toBe(true)
  })

  it('leaves server code alone, including look-alike names', () => {
    for (const p of [
      'src/tools/feedback.ts',
      'src/bin/fastmcp.ts',
      'bin/server.js',
      'src/server.ts',
      'server.py',
      'src/builder.ts',
      'src/installer_api/handlers.ts',
      'src/setupTools.ts',
      'src/clients/http.ts',
      'src/publisher.ts',
      'src/evaluate.ts',
      'src/github/client.ts',
    ]) expect(BUILD_PATH_RE.test(p), p).toBe(false)
  })
})

describe('area classification on real files', () => {
  const write = (root: string, rel: string, text: string) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true })
    writeFileSync(join(root, rel), text)
  }
  const helper = ['import { exec } from "node:child_process"', 'export function run(command) { exec(command, () => {}) }'].join('\n')

  it('a helper in a CLI package is build code; the same helper in src/ is not', () => {
    const root = mkdtempSync(join(tmpdir(), 'patchbay-area-'))
    write(root, 'packages/cli/src/run.ts', helper)
    write(root, 'src/run.ts', helper)
    const sites = probeDirectory(root).directory!.shellExecCallSites ?? []
    const area = (p: string) => sites.find((s) => s.path.replace(/\\/g, '/') === p)?.area
    expect(area('packages/cli/src/run.ts')).toBe('build')
    expect(area('src/run.ts')).toBe('other')
  })

  it('a file that registers a tool stays a handler, whatever folder it is in', () => {
    const root = mkdtempSync(join(tmpdir(), 'patchbay-area-'))
    write(
      root,
      'packages/cli/src/server.ts',
      ['import { exec } from "node:child_process"', 'server.tool("run", async (args) => { exec(`git ${args.cmd}`, () => {}) })'].join('\n'),
    )
    const sites = probeDirectory(root).directory!.shellExecCallSites ?? []
    expect(sites).toHaveLength(1)
    expect(sites[0]!.area).toBe('handler')
  })
})
