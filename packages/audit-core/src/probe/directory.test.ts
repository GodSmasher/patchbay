import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { probeDirectory } from './directory'

function mkdir(): string {
  return mkdtempSync(join(tmpdir(), 'patchbay-audit-'))
}

describe('probeDirectory', () => {
  it('detects an openai-shaped secret', () => {
    const root = mkdir()
    // Assemble the test key from fragments so the pre-commit secret
    // scanner, which uses the same tightened regex as audit-core,
    // does not flag this test source. The scanner matches the runtime
    // value in the written file, not the source literal.
    const testKey = 'sk' + '-' + 'abcdefghij1234567890ABCDEFGHIJabcdefghij1234'
    writeFileSync(join(root, 'client.ts'), `const key = "${testKey}"\n`)
    const snap = probeDirectory(root)
    expect(snap.directory!.secretHits.some((h) => h.pattern === 'openai-key')).toBe(true)
  })

  it('collects env vars used', () => {
    const root = mkdir()
    writeFileSync(join(root, 'a.ts'), 'const k = process.env.OPENAI_API_KEY\n')
    writeFileSync(join(root, 'b.py'), "import os\nos.environ['SLACK_TOKEN']\n")
    const snap = probeDirectory(root)
    expect(snap.directory!.envVarsUsed).toContain('OPENAI_API_KEY')
    expect(snap.directory!.envVarsUsed).toContain('SLACK_TOKEN')
  })

  it('ignores node_modules', () => {
    const root = mkdir()
    mkdirSync(join(root, 'node_modules'))
    const fixtureKey = 'sk' + '-aaaaaaaaaaaaaaaaaaaa1234'
    writeFileSync(join(root, 'node_modules', 'bad.ts'), `const k = "${fixtureKey}"\n`)
    writeFileSync(join(root, 'ok.ts'), '// no secret here\n')
    const snap = probeDirectory(root)
    expect(snap.directory!.secretHits).toEqual([])
  })

  it('detects js-exec shell call site in tool handler', () => {
    const root = mkdir()
    writeFileSync(
      join(root, 'tool.ts'),
      [
        'import { exec } from "node:child_process"',
        'export async function run(args: { branch: string }) {',
        '  return new Promise((resolve) => exec(`git checkout ${args.branch}`, resolve))',
        '}',
      ].join('\n'),
    )
    const snap = probeDirectory(root)
    const sites = snap.directory!.shellExecCallSites ?? []
    expect(sites.length).toBeGreaterThan(0)
    expect(sites[0]!.kind).toBe('js-exec')
    expect(sites[0]!.taintSource).toBe('args')
  })

  it('detects py-subprocess shell=True with f-string', () => {
    const root = mkdir()
    writeFileSync(
      join(root, 'server.py'),
      [
        'import subprocess',
        'def handler(req):',
        '    subprocess.run(f"rm -rf {req.path}", shell=True, check=True)',
      ].join('\n'),
    )
    const snap = probeDirectory(root)
    const sites = snap.directory!.shellExecCallSites ?? []
    expect(sites.length).toBe(1)
    expect(sites[0]!.kind).toBe('py-subprocess')
    expect(sites[0]!.taintSource).toBe('req.path')
  })

  it('skips shell-call detection in test paths (not FP ammo)', () => {
    const root = mkdir()
    mkdirSync(join(root, '__tests__'))
    writeFileSync(
      join(root, '__tests__', 'tool.test.ts'),
      'exec(`echo ${userInput}`)\n',
    )
    const snap = probeDirectory(root)
    expect(snap.directory!.shellExecCallSites ?? []).toEqual([])
  })

  it('parses package.json dependencies for SRC-DEP-001', () => {
    const root = mkdir()
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'x',
        dependencies: { '@modelcontextprotocol/sdk': '^1.20.0', zod: '^3.22.0' },
        devDependencies: { vitest: '^1.0.0' },
      }),
    )
    const snap = probeDirectory(root)
    const manifests = snap.directory!.dependencyManifests ?? []
    expect(manifests).toHaveLength(1)
    expect(manifests[0]!.kind).toBe('npm')
    const names = manifests[0]!.deps.map((d) => d.name)
    expect(names).toContain('@modelcontextprotocol/sdk')
    expect(names).toContain('zod')
    expect(names).toContain('vitest')
  })

  it('parses pyproject.toml project dependencies', () => {
    const root = mkdir()
    writeFileSync(
      join(root, 'pyproject.toml'),
      [
        '[project]',
        'name = "my-mcp"',
        'dependencies = ["mcp>=1.27.2", "httpx>=0.27"]',
      ].join('\n'),
    )
    const snap = probeDirectory(root)
    const manifests = snap.directory!.dependencyManifests ?? []
    expect(manifests).toHaveLength(1)
    expect(manifests[0]!.kind).toBe('python-toml')
    expect(manifests[0]!.deps.map((d) => d.name).sort()).toEqual(['httpx', 'mcp'])
  })

  it('parses requirements.txt', () => {
    const root = mkdir()
    writeFileSync(
      join(root, 'requirements.txt'),
      ['# comment', 'mcp==1.26.0', 'httpx>=0.27', '-r requirements-dev.txt'].join('\n'),
    )
    const snap = probeDirectory(root)
    const manifests = snap.directory!.dependencyManifests ?? []
    expect(manifests).toHaveLength(1)
    expect(manifests[0]!.deps.map((d) => d.name).sort()).toEqual(['httpx', 'mcp'])
  })
})
