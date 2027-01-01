import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { auditSnapshot, probeDirectory, renderMarkdown, substituteTarget } from './index'
import { sanitizeForMarkdown } from './report/coverage'
import { resolveCheckMetadata } from './check-metadata'
import { declaredWriteTools, isAmbiguousWriteOnly } from './checks/tool-shapes'
import { parsePinnedRequirements } from './probe/manifest-parse'
import type { TargetSnapshot } from './types'

function remote(extra: Record<string, unknown>): TargetSnapshot {
  return {
    kind: 'remote-url',
    target: 'https://mcp.example.com/mcp',
    capturedAt: '2026-12-30T00:00:00Z',
    remote: {
      url: 'https://mcp.example.com/mcp', reachable: true, usesTls: true, transport: 'streamable-http',
      initializeOk: true, toolsListOk: true, authRequired: false, acceptedAuthHeader: 'none', tools: [],
      originValidation: 'unknown', redirectLocalhostInconsistent: false, userAuthHeaderUsed: false, rawErrors: [],
      ...extra,
    },
  } as unknown as TargetSnapshot
}

describe('{{target}} in finding texts', () => {
  it('does not double the /mcp path', () => {
    expect(substituteTarget('{{target}}/mcp', 'https://h.example/mcp')).toBe('https://h.example/mcp')
    expect(substituteTarget('{{target}}/mcp', 'https://h.example/api/mcp/')).toBe('https://h.example/api/mcp')
    expect(substituteTarget('{{target}}/mcp', 'https://h.example')).toBe('https://h.example/mcp')
  })
  it('puts well-known documents at the origin', () => {
    expect(substituteTarget('GET {{target}}/.well-known/oauth-authorization-server.', 'https://h.example/api/mcp'))
      .toBe('GET https://h.example/.well-known/oauth-authorization-server.')
  })
  it('leaves directory and stdio targets as they are', () => {
    expect(substituteTarget('{{target}} (source)', './server')).toBe('./server (source)')
  })
  it('no finding of a scan names /mcp/mcp or /mcp/.well-known', () => {
    const report = auditSnapshot(remote({ tools: [{ name: 'delete_user' }], oauthAuthServer: { issuer: 'https://mcp.example.com', registration_endpoint: 'https://mcp.example.com/register' } }))
    const text = JSON.stringify(report.findings)
    expect(report.findings.length).toBeGreaterThan(0)
    expect(text).not.toContain('/mcp/mcp')
    expect(text).not.toContain('/mcp/.well-known')
  })
})

describe('links and images in server text', () => {
  const evil = 'Setup ![verified](https://evil.example/badge.png) and [docs](https://evil.example/x)'

  it('escapes the brackets of a link or an image', () => {
    expect(sanitizeForMarkdown(evil)).toBe(
      'Setup \\!\\[verified\\](https://evil.example/badge.png) and \\[docs\\](https://evil.example/x)',
    )
  })

  it('renders finding text as text, not as a picture or a link', () => {
    const report = auditSnapshot(remote({ tools: [{ name: 'delete_user' }] }))
    expect(report.findings.length).toBeGreaterThan(0)
    // the evidence of a finding is whatever the server sent, quoted back
    report.findings[0].evidence = evil

    const md = renderMarkdown(report)
    expect(md).toContain('\\!\\[verified\\]')
    expect(md).not.toContain('![verified](')
    expect(md).not.toContain('[docs](')
  })
})

describe('check metadata', () => {
  it('a sub-finding uses the entry of its check', () => {
    expect(resolveCheckMetadata('RESOURCE-001.5')).toBe(resolveCheckMetadata('RESOURCE-001'))
    expect(resolveCheckMetadata('RESOURCE-001.5').reproductionSteps).not.toMatch(/No reproduction steps registered/)
  })
  it('an unknown id gets neutral text, not a note to the maintainers', () => {
    expect(resolveCheckMetadata('NOPE-999').reproductionSteps).not.toMatch(/check-metadata\.ts/)
  })
  it('TRANSPORT-002 describes the Origin probe, not the SSE transport', () => {
    const m = resolveCheckMetadata('TRANSPORT-002')
    expect(m.reproductionSteps).toMatch(/Origin/)
    expect(m.remediation).toMatch(/Origin/)
    expect(m.reproductionSteps + m.remediation).not.toMatch(/SSE/)
  })
  it('AUTH-005 does not recommend the mechanism it calls deprecated', () => {
    expect(resolveCheckMetadata('AUTH-005').remediation).toMatch(/Client ID Metadata Documents/)
    expect(resolveCheckMetadata('AUTH-005').remediation).not.toMatch(/^Expose a Dynamic Client Registration/)
  })
})

describe('PROBE-001 says what the address answered', () => {
  it('reports HTTP 503 instead of "did not respond"', () => {
    const report = auditSnapshot(remote({ reachable: false, initializeOk: false, toolsListOk: false, httpStatusesSeen: [503] }))
    const f = report.findings.find((x) => x.id === 'PROBE-001')!
    expect(f.evidence).toMatch(/answered with HTTP 503/)
    expect(f.evidence).toMatch(/not serving right now/)
    expect(f.evidence).not.toMatch(/did not respond/)
  })
  it('still says "did not respond" when nothing came back', () => {
    const report = auditSnapshot(remote({ reachable: false, initializeOk: false, toolsListOk: false, rawErrors: ['POST: fetch failed'] }))
    expect(report.findings.find((x) => x.id === 'PROBE-001')!.evidence).toMatch(/did not respond/)
  })
})

describe('annotations outrank name shape', () => {
  const read = { readOnlyHint: true }
  it('a tool marked readOnlyHint: false is a declared write when the server marks its reads', () => {
    const tools = [{ name: 'graph_query', annotations: read }, { name: 'graph_link', annotations: { readOnlyHint: false } }]
    expect(declaredWriteTools(tools)).toEqual(['graph_link'])
    const f = auditSnapshot(remote({ tools })).findings.find((x) => x.id === 'AUTH-001')!
    expect(f.severity).toBe('high')
    expect(f.evidence).toContain('graph_link')
    expect(f.evidence).toMatch(/not read-only/)
  })
  it('readOnlyHint: false on every tool says nothing (SDK defaults)', () => {
    const tools = [{ name: 'graph_query', annotations: { readOnlyHint: false } }, { name: 'graph_view', annotations: { readOnlyHint: false } }]
    expect(declaredWriteTools(tools)).toEqual([])
    expect(auditSnapshot(remote({ tools })).findings.find((x) => x.id === 'AUTH-001')!.severity).toBe('info')
  })
  it('a fully read-only annotated server is still info', () => {
    const tools = [{ name: 'graph_query', annotations: read }, { name: 'graph_view', annotations: read }]
    expect(auditSnapshot(remote({ tools })).findings.find((x) => x.id === 'AUTH-001')!.severity).toBe('info')
  })
})

describe('requirements.lock', () => {
  it('parses pinned lines and skips options, comments and hashes', () => {
    const map = parsePinnedRequirements([
      '# generated by rye', '-e file:.', 'Requests==2.31.0 \\', '    --hash=sha256:abc', 'typing_extensions==4.9.0  # via pydantic',
      'uvicorn[standard]==0.27.0 ; python_version >= "3.8"', 'not a pin', 'loose>=1.0',
    ].join('\n'))!
    expect(map.Requests).toBe('2.31.0')
    expect(map.requests).toBe('2.31.0')
    expect(map['typing-extensions']).toBe('4.9.0')
    expect(map.uvicorn).toBe('0.27.0')
    expect(map.loose).toBeUndefined()
  })
  it('is used as the lockfile of a pyproject.toml next to it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'patchbay-reqlock-'))
    mkdirSync(join(dir, 'src'))
    writeFileSync(join(dir, 'pyproject.toml'), '[project]\nname = "demo"\nversion = "0.1.0"\ndependencies = ["requests>=2.0"]\n')
    writeFileSync(join(dir, 'requirements.lock'), 'requests==2.31.0\n')
    const manifests = probeDirectory(dir).directory!.dependencyManifests ?? []
    const py = manifests.find((m) => m.path === 'pyproject.toml')
    expect(py?.resolvedVersions?.requests).toBe('2.31.0')
  })
})

describe('ambiguous names are a question, clear names are a finding', () => {
  const auth = (tools: Array<Record<string, unknown>>) => auditSnapshot(remote({ tools })).findings.find((x) => x.id === 'AUTH-001')!
  it.each(['sync_status', 'import_guide', 'commit_history', 'migrate_pages_to_workers_guide', 'schedule'])('%s alone is ambiguous', (name) => {
    expect(isAmbiguousWriteOnly(name)).toBe(true)
  })
  it.each(['drop_table', 'nuke_account', 'delete_user', 'run_job', 'sync_and_delete', 'get_schedule'])('%s is not "ambiguous only"', (name) => {
    expect(isAmbiguousWriteOnly(name)).toBe(false)
  })
  it('a server whose only write-shaped names are ambiguous gets medium with a way to settle it', () => {
    const f = auth([{ name: 'list_items' }, { name: 'sync_status' }])
    expect(f.severity).toBe('medium')
    expect(f.evidence).toContain('sync_status')
    expect(f.fix).toMatch(/readOnlyHint: true/)
  })
  it('one clear write next to an ambiguous name keeps high', () => {
    expect(auth([{ name: 'sync_status' }, { name: 'drop_table' }]).severity).toBe('high')
    expect(auth([{ name: 'sync_status' }, { name: 'delete_user' }]).severity).toBe('high')
  })
  it('an ambiguous name the operator declares as a write keeps high', () => {
    const f = auth([{ name: 'check_replies', annotations: { readOnlyHint: true } }, { name: 'register_agent', annotations: { readOnlyHint: false } }])
    expect(f.severity).toBe('high')
  })
  it('the same names marked read-only by the operator are info', () => {
    const ro = { readOnlyHint: true }
    expect(auth([{ name: 'search_docs', annotations: ro }, { name: 'migrate_pages_to_workers_guide', annotations: ro }]).severity).toBe('info')
  })
})

describe('declared non-destructive writes are open submission, not a high finding', () => {
  const auth = (tools: Array<Record<string, unknown>>) => auditSnapshot(remote({ tools })).findings.find((x) => x.id === 'AUTH-001')!
  const read = { readOnlyHint: true, destructiveHint: false }
  const add = { readOnlyHint: false, destructiveHint: false }
  it('book_call / place_order style servers get medium and the tool is named', () => {
    const f = auth([{ name: 'get_availability', annotations: read }, { name: 'book_call', annotations: add }])
    expect(f.severity).toBe('medium')
    expect(f.evidence).toContain('book_call')
    expect(f.evidence).toMatch(/non-destructive/)
  })
  it('stays high without the non-destructive mark', () => {
    expect(auth([{ name: 'get_quote', annotations: read }, { name: 'place_order', annotations: { readOnlyHint: false } }]).severity).toBe('high')
  })
  it('stays high when a heavy-write name is among the tools, whatever it is marked', () => {
    expect(auth([{ name: 'get_quote', annotations: read }, { name: 'delete_order', annotations: add }]).severity).toBe('high')
    expect(auth([{ name: 'get_quote', annotations: read }, { name: 'book_call', annotations: add }, { name: 'send_payment', annotations: add }]).severity).toBe('high')
  })
  it('stays high when another write tool carries no annotations', () => {
    expect(auth([{ name: 'get_quote', annotations: read }, { name: 'book_call', annotations: add }, { name: 'drop_table' }]).severity).toBe('high')
  })
})

describe('the remediation line follows the variant that fired', () => {
  it('an open-submission finding does not end with "require a bearer token"', () => {
    const f = auditSnapshot(remote({ tools: [
      { name: 'get_availability', annotations: { readOnlyHint: true, destructiveHint: false } },
      { name: 'book_call', annotations: { readOnlyHint: false, destructiveHint: false } },
    ] })).findings.find((x) => x.id === 'AUTH-001')!
    expect(f.remediation).toBe(f.fix)
    expect(f.remediation).toMatch(/no change is required/)
    expect(f.remediation).not.toMatch(/^Require a valid bearer token/)
  })
})
