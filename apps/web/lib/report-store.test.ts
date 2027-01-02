import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@vercel/kv', () => ({ kv: {} }))

import { loadLatestForTarget, loadReport, loadScanReport, saveReport, shortId, type StoredReport } from './report-store'
import { POST as postReport } from '../app/api/report/route'
import { GET as getBadge } from '../app/api/badge/[...key]/route'

// No KV env and NODE_ENV=test: the store runs on its in-memory maps.

const clean = (target: string) => ({
  target,
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  findings: [],
  snapshot: { remote: { reachable: true } },
})

const bad = (target: string) => ({
  target,
  summary: { critical: 0, high: 2, medium: 0, low: 0, info: 0 },
  findings: [
    { id: 'AUTH-001', severity: 'high' },
    { id: 'HEADERS-001', severity: 'high' },
  ],
  snapshot: { remote: { reachable: true } },
})

function entry(body: { target: string; summary: Record<string, number> }, source?: 'scan' | 'cli'): StoredReport {
  return {
    id: shortId(JSON.stringify(body)),
    target: body.target,
    summary: body.summary,
    storedAt: new Date().toISOString(),
    body,
    ...(source ? { source } : {}),
  }
}

async function post(body: unknown): Promise<{ id: string }> {
  const res = await postReport(new Request('https://patchbay.test/api/report', {
    method: 'POST',
    body: JSON.stringify(body),
  }))
  expect(res.status).toBe(200)
  return res.json() as Promise<{ id: string }>
}

async function badge(key: string): Promise<string> {
  const res = await getBadge(new Request('https://patchbay.test/api/badge/x'), {
    params: Promise.resolve({ key: [key] }),
  })
  return res.text()
}

let n = 0
let target = ''
beforeEach(() => {
  n += 1
  target = `https://server-${n}.example/mcp`
})

describe('report provenance', () => {
  it('a scan from this server sets the badge for its target', async () => {
    await saveReport(entry(bad(target), 'scan'))
    expect((await loadLatestForTarget(target))?.source).toBe('scan')
    expect(await badge(encodeURIComponent(target) + '.svg')).toContain('C (70)')
  })

  it('a posted report does not set the badge of a target without a scan', async () => {
    await post(clean(target))
    expect(await loadLatestForTarget(target)).toBeNull()
    expect(await badge(encodeURIComponent(target) + '.svg')).toContain('no scan yet')
  })

  it('a posted clean report cannot lift the badge of a scanned target', async () => {
    await saveReport(entry(bad(target), 'scan'))
    await post(clean(target))
    const svg = await badge(encodeURIComponent(target) + '.svg')
    expect(svg).toContain('C (70)')
    expect(svg).not.toContain('A+')
  })

  it('posted critical findings cannot sink the badge of a clean target', async () => {
    await saveReport(entry(clean(target), 'scan'))
    await post({
      target,
      summary: { critical: 4, high: 0, medium: 0, low: 0, info: 0 },
      findings: ['AUTH-001', 'AUTH-002', 'SECRET-001', 'POISONING-001'].map((id) => ({ id, severity: 'critical' })),
      snapshot: { remote: { reachable: true } },
    })
    expect(await badge(encodeURIComponent(target) + '.svg')).toContain('A+ (100)')
  })

  it('a posted report is stored as cli and keeps its own page', async () => {
    const { id } = await post(clean(target))
    expect((await loadReport(id))?.source).toBe('cli')
    expect(await loadScanReport(id)).toBeNull()
  })

  it('the caller cannot claim the scan source in the body', async () => {
    const { id } = await post({ ...clean(target), source: 'scan' })
    expect((await loadReport(id))?.source).toBe('cli')
    expect(await badge(id)).toContain('no scan yet')
  })

  it('posting the same body as a scan does not strip its provenance', async () => {
    const scanned = entry(bad(target), 'scan')
    await saveReport(scanned)
    const { id } = await post(bad(target))
    expect(id).toBe(scanned.id)
    expect((await loadReport(id))?.source).toBe('scan')
  })

  it('a badge by report id is graded only for a scan', async () => {
    const scanned = entry(bad(target), 'scan')
    await saveReport(scanned)
    expect(await badge(scanned.id)).toContain('C (70)')
    const legacy = entry(clean(`${target}/legacy`))
    await saveReport(legacy)
    expect(await badge(legacy.id)).toContain('no scan yet')
  })
})
