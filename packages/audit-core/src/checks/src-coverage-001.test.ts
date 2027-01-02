import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { auditSnapshot, probeDirectory, renderMarkdown, renderTerminal } from '../index'
import { srcCoverage001 } from './src-coverage-001'
import { dirSnap, remoteSnap } from './test-helpers'

function mkdir(): string {
  return mkdtempSync(join(tmpdir(), 'patchbay-src-coverage-'))
}

describe('SRC-COVERAGE-001', () => {
  it('fires at info for a Rust-only repository and keeps the report from saying all clean', () => {
    const root = mkdir()
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'Cargo.toml'), '[package]\nname = "rust-mcp"\n')
    writeFileSync(join(root, 'src', 'main.rs'), 'fn main() {}\n')
    writeFileSync(join(root, 'src', 'lib.rs'), 'pub fn run() {}\n')

    const report = auditSnapshot(probeDirectory(root, { probeGitHistory: false, probeGitDrift: false }))
    const hits = report.findings.filter((f) => f.id === 'SRC-COVERAGE-001')
    expect(hits).toHaveLength(1)
    expect(hits[0]!.severity).toBe('info')
    expect(hits[0]!.title).toBe('Source checks did not run on Rust')
    expect(hits[0]!.evidence).toContain('2 Rust source files')
    expect(hits[0]!.evidence).toContain('`src/lib.rs`')
    expect(hits[0]!.evidence).toContain('Read by the working-tree source checks: none')
    expect(hits[0]!.evidence).toContain('does not mean the Rust code is clean')
    expect(report.summary.info).toBe(1)

    const md = renderMarkdown(report)
    expect(md).not.toContain('all clean')
    expect(md).toContain('Source checks did not run on Rust')

    const term = renderTerminal(report, { color: false, showCta: false })
    expect(term).not.toContain('all clean')
    expect(term).toContain('SRC-COVERAGE-001')
  })

  it('reports a substantial Rust minority and still reads TypeScript', () => {
    const root = mkdir()
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'src', 'server.ts'), 'const k = process.env.OPENAI_API_KEY\n')
    writeFileSync(join(root, 'src', 'tools.ts'), 'export const name = "demo"\n')
    for (let i = 1; i <= 6; i++) {
      writeFileSync(join(root, 'src', `z${i}.rs`), 'fn main() {}\n')
    }

    const snap = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false })
    const coverage = snap.directory!.sourceLanguages!
    expect(coverage.seen).toHaveLength(2)
    expect(coverage.seen).toEqual(expect.arrayContaining([
      { language: 'TypeScript', files: 2, examples: ['src/server.ts', 'src/tools.ts'] },
      { language: 'Rust', files: 6, examples: ['src/z1.rs', 'src/z2.rs', 'src/z3.rs'] },
    ]))
    expect(coverage.readable).toEqual(['TypeScript'])
    expect(snap.directory!.envVarsUsed).toContain('OPENAI_API_KEY')

    const report = auditSnapshot(snap)
    const hits = report.findings.filter((f) => f.id === 'SRC-COVERAGE-001')
    expect(hits).toHaveLength(1)
    expect(hits[0]!.severity).toBe('info')
    expect(hits[0]!.title).toBe('Source checks did not run on Rust')
    expect(hits[0]!.evidence).toContain('6 Rust source files (75% of 8 source files)')
    expect(hits[0]!.evidence).toContain('Read by the working-tree source checks: TypeScript (2 files)')
    expect(hits[0]!.evidence).toContain('Not read: Rust (6 files)')
  })

  it('stays quiet for one shell script and one SQL file beside TypeScript', () => {
    const root = mkdir()
    mkdirSync(join(root, 'src'))
    mkdirSync(join(root, 'scripts'))
    mkdirSync(join(root, 'db'))
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1\n')
    writeFileSync(join(root, 'src', 'b.ts'), 'export const b = 2\n')
    writeFileSync(join(root, 'src', 'c.ts'), 'export const c = 3\n')
    writeFileSync(join(root, 'scripts', 'deploy.sh'), '#!/usr/bin/env bash\necho deploy\n')
    writeFileSync(join(root, 'db', 'schema.sql'), 'create table demo (id integer);\n')

    const snap = probeDirectory(root, { probeGitHistory: false, probeGitDrift: false })
    const languages = snap.directory!.sourceLanguages!.seen.map((entry) => entry.language).sort()
    expect(languages).toEqual(['SQL', 'Shell', 'TypeScript'])
    const hits = auditSnapshot(snap).findings.filter((f) => f.id === 'SRC-COVERAGE-001')
    expect(hits).toEqual([])
  })

  it('stays quiet when every source language seen is readable', () => {
    const out = srcCoverage001.run(dirSnap({
      sourceLanguages: {
        seen: [
          { language: 'Python', files: 3, examples: ['app.py'] },
          { language: 'TypeScript', files: 1, examples: ['client.ts'] },
        ],
        readable: ['Python', 'TypeScript'],
      },
    }))
    expect(out).toEqual([])
  })

  it('omits unread languages at or below the small-file cutoff in a mostly readable repository', () => {
    const out = srcCoverage001.run(dirSnap({
      sourceLanguages: {
        seen: [
          { language: 'TypeScript', files: 20, examples: ['src/index.ts'] },
          { language: 'Shell', files: 5, examples: ['scripts/deploy.sh'] },
          { language: 'SQL', files: 1, examples: ['db/schema.sql'] },
        ],
        readable: ['TypeScript'],
      },
    }))
    expect(out).toEqual([])
  })

  it('reports a language above the cutoff and keeps a tiny one out of the finding', () => {
    const out = srcCoverage001.run(dirSnap({
      sourceLanguages: {
        seen: [
          { language: 'TypeScript', files: 20, examples: ['src/index.ts'] },
          { language: 'Shell', files: 6, examples: ['scripts/deploy.sh'] },
          { language: 'SQL', files: 1, examples: ['db/schema.sql'] },
        ],
        readable: ['TypeScript'],
      },
    }))
    expect(out).toHaveLength(1)
    expect(out[0]!.title).toBe('Source checks did not run on Shell')
    expect(out[0]!.severity).toBe('info')
    expect(out[0]!.evidence).toContain('6 Shell source files (22% of 27 source files)')
    expect(out[0]!.evidence).toContain('Not read: Shell (6 files).')
  })

  it('names the languages under the cutoff as a remainder so the unread total adds up', () => {
    const out = srcCoverage001.run(dirSnap({
      sourceLanguages: {
        seen: [
          { language: 'TypeScript', files: 53, examples: ['src/index.ts'] },
          { language: 'Rust', files: 44, examples: ['crates/core/src/lib.rs'] },
          { language: 'Shell', files: 2, examples: ['scripts/install.sh'] },
          { language: 'SQL', files: 1, examples: ['db/schema.sql'] },
        ],
        readable: ['TypeScript'],
      },
    }))
    expect(out).toHaveLength(1)
    const evidence = out[0]!.evidence
    expect(evidence).toContain('saw 47 unread source files out of 100 source files (47%)')
    expect(evidence).toContain('- Rust: 44 Rust source files (44% of 100 source files)')
    expect(evidence).toContain(
      '- other: 3 unread source files (3% of 100 source files) in 2 languages below the 5-file cutoff.',
    )
    expect(out[0]!.title).toBe('Source checks did not run on Rust')
  })

  it('emits one finding listing all unread languages when unread files are at least half the source tree', () => {
    const out = srcCoverage001.run(dirSnap({
      sourceLanguages: {
        seen: [
          { language: 'Rust', files: 3, examples: ['src/main.rs'] },
          { language: 'Go', files: 1, examples: ['cmd/server.go'] },
          { language: 'TypeScript', files: 2, examples: ['src/index.ts'] },
        ],
        readable: ['TypeScript'],
      },
    }))
    expect(out).toHaveLength(1)
    expect(out[0]!.title).toBe('Source checks did not run on Rust and Go')
    expect(out[0]!.severity).toBe('info')
    expect(out[0]!.evidence).toContain('4 unread source files out of 6 source files (67%)')
    expect(out[0]!.evidence).toContain('Not read: Rust (3 files), Go (1 file).')
  })

  it('stays quiet on snapshots without language coverage or with no source files', () => {
    expect(srcCoverage001.run(dirSnap())).toEqual([])
    expect(srcCoverage001.run(dirSnap({
      sourceLanguages: { seen: [], readable: [] },
    }))).toEqual([])
  })

  it('does not fire on remote snapshots', () => {
    expect(srcCoverage001.run(remoteSnap())).toEqual([])
  })
})
