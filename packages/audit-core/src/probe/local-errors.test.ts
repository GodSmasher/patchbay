import { describe, expect, it } from 'vitest'
import { disclosure001 } from '../checks/disclosure-001'
import type { ManifestStore } from '../lib/manifest-store'
import { probeRemote } from './remote'

/**
 * A scanner that cannot write its own state directory (read-only file
 * system on a serverless host) must not report its own path as something
 * the scanned server disclosed.
 */
describe('probeRemote: the scanner’s own errors', () => {
  const tools = { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'get_user', description: 'reads a user', inputSchema: { type: 'object' } }] } }
  const fetchImpl = (async () => new Response(JSON.stringify(tools), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
  const readOnly: ManifestStore = {
    pathFor: () => '/home/sbx_user1051/.patchbay/manifests/x.json',
    load: () => null,
    save: () => {
      throw new Error("EROFS: read-only file system, mkdir '/home/sbx_user1051/.patchbay/manifests'")
    },
  }

  it('keeps a failing manifest store out of rawErrors', async () => {
    const snap = await probeRemote('https://mcp.example.com/mcp', { fetchImpl, manifestStore: readOnly })
    expect(snap.remote?.toolsListOk).toBe(true)
    expect(snap.remote?.rawErrors.join('\n')).not.toContain('.patchbay')
    expect(snap.remote?.localErrors?.join('\n')).toContain('manifest store')
  })

  it('does not turn it into a DISCLOSURE-001 finding', async () => {
    const snap = await probeRemote('https://mcp.example.com/mcp', { fetchImpl, manifestStore: readOnly })
    expect(disclosure001.run(snap)).toEqual([])
  })
})
