import { describe, expect, it } from 'vitest'
import type { TargetSnapshot } from '../types'
import { auth001 } from './auth-001'

function snap(overrides: Partial<NonNullable<TargetSnapshot['remote']>> & { url: string }): TargetSnapshot {
  const { url, ...rest } = overrides
  return {
    kind: 'remote-url',
    target: url,
    capturedAt: new Date().toISOString(),
    remote: {
      url,
      reachable: true,
      usesTls: true,
      initializeOk: true,
      toolsListOk: true,
      authRequired: false,
      acceptedAuthHeader: 'none',
      transport: 'streamable-http',
      tools: [],
      rawErrors: [],
      ...rest,
    },
  }
}

describe('AUTH-001', () => {
  it('fires high when server has write tools, no auth is advertised and no call was tested', () => {
    const r = auth001.run(snap({ url: 'https://x', tools: [{ name: 'get_user' }, { name: 'delete_user' }] }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('high')
    expect(r[0]!.evidence).toContain('delete_user')
  })

  it('fires info (not critical) for public read-only server', () => {
    const r = auth001.run(snap({ url: 'https://x', tools: [{ name: 'get_user' }, { name: 'search' }] }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
    expect(r[0]!.title.toLowerCase()).toContain('read-only')
  })

  it('does not fire when auth is required', () => {
    expect(auth001.run(snap({ url: 'https://x', authRequired: true, toolsListOk: false }))).toEqual([])
  })

  it('does not fire when server is unreachable', () => {
    const s = snap({ url: 'https://x' })
    s.remote!.reachable = false
    expect(auth001.run(s)).toEqual([])
  })

  it('does not fire on directory-only snapshots', () => {
    expect(auth001.run({ kind: 'directory', target: '/tmp', capturedAt: '' })).toEqual([])
  })

  it('downgrades to info when server declares publicByDesign (even with write tools)', () => {
    const r = auth001.run(snap({
      url: 'https://x',
      tools: [{ name: 'start_swap' }, { name: 'create_order' }],
      publicByDesign: true,
      publicByDesignEvidence: 'mcp.authentication: "none"',
    }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
    expect(r[0]!.title.toLowerCase()).toContain('documented')
    expect(r[0]!.evidence).toContain('ai-catalog.json')
    expect(r[0]!.evidence).toContain('mcp.authentication')
  })

  it('publicByDesign takes precedence over write-tool detection', () => {
    const withoutFlag = auth001.run(snap({ url: 'https://x', tools: [{ name: 'delete_record' }] }))
    const withFlag = auth001.run(snap({ url: 'https://x', tools: [{ name: 'delete_record' }], publicByDesign: true }))
    expect(withoutFlag[0]!.severity).toBe('high')
    expect(withFlag[0]!.severity).toBe('info')
  })

  it('downgrades *.googleapis.com to info (IAM-protected at transport layer)', () => {
    const r = auth001.run(snap({ url: 'https://bigquery.googleapis.com/mcp', tools: [{ name: 'execute_sql' }, { name: 'list_datasets' }] }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
    expect(r[0]!.title).toContain('Google Cloud IAM')
  })

  it('downgrades *.amazonaws.com to info (AWS SigV4 at transport layer)', () => {
    const r = auth001.run(snap({ url: 'https://knowledge-mcp.global.api.aws/mcp', tools: [{ name: 'create_index' }] }))
    expect(r).toHaveLength(1)
    expect(r[0]!.severity).toBe('info')
  })

  it('scaffolding-only mutation (execute_sql) is high, not critical', () => {
    // `execute` is a WRITES verb but SCAFFOLDING-shaped: scanner cannot prove
    // without issuing a destructive call whether this alters third-party
    // state. High rather than critical, with the tool name surfaced.
    const r = auth001.run(snap({ url: 'https://random-startup.io/mcp', tools: [{ name: 'execute_sql' }] }))
    expect(r[0]!.severity).toBe('high')
    expect(r[0]!.title).toContain('scaffolding/ambiguous-mutation')
  })

  it('heavy-write mutation (send_payment) is high until a call is shown to succeed', () => {
    // Explicit heavy-write intent — no one deploys `send_payment`
    // unauthenticated by accident.
    const r = auth001.run(snap({ url: 'https://random-startup.io/mcp', tools: [{ name: 'send_payment' }] }))
    expect(r[0]!.severity).toBe('high')
  })

  it('scaffolding + heavy-write together → heavy wording wins', () => {
    const r = auth001.run(snap({ url: 'https://random-startup.io/mcp', tools: [{ name: 'start_app' }, { name: 'delete_user' }] }))
    expect(r[0]!.severity).toBe('high')
  })

  describe('auto-detected public read-only catalog', () => {
    it('docs-shaped tools auto-downgrade to info (medium confidence)', () => {
      // Wave-style: docs server, every tool is a read.
      const r = auth001.run(snap({ url: 'https://wave.co/mcp', tools: [
        { name: 'search_docs' }, { name: 'get_doc_section' }, { name: 'list_api_endpoints' },
      ] }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.confidence).toBe('medium')
      expect(r[0]!.title).toMatch(/Auto-detected public read-only/)
    })

    it('a single write-shaped tool rules out auto-detect', () => {
      // SimFuse-style: catalog server, but at least one `create_` tool.
      // Heuristic refuses to auto-classify; reverts to normal AUTH-001 path.
      const r = auth001.run(snap({ url: 'https://simfuse.app/mcp', tools: [
        { name: 'search_trips' }, { name: 'get_quote' }, { name: 'create_checkout_link' },
      ] }))
      expect(r[0]!.severity).not.toBe('info')
    })

    it('empty tools list does NOT take the auto-detect branch', () => {
      // Empty tools lands in the older !hasWriteTools path (info, "Public
      // read-only server" title) — NOT the new auto-detect branch (which
      // would title "Auto-detected ..."). Ensures the stricter title is
      // reserved for actual tool-shape evidence.
      const r = auth001.run(snap({ url: 'https://empty.io/mcp', tools: [] }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.title).not.toMatch(/Auto-detected/)
    })

    it('explicit ai-catalog.json beats the auto-detect', () => {
      // publicByDesign branch still fires first (high confidence) even when
      // tools would also match isReadOnlyCatalog.
      const r = auth001.run(snap({
        url: 'https://wave.co/mcp',
        publicByDesign: true,
        publicByDesignEvidence: 'ai-catalog.json',
        tools: [{ name: 'search_docs' }],
      }))
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.confidence).toBe('high')
      expect(r[0]!.title).toMatch(/Public, documented/)
    })

    it('tools with no verb token (just nouns) pass the heuristic', () => {
      // Edge case: tools named purely by domain noun — no verb at all.
      // No WRITES token = treat as read-only.
      const r = auth001.run(snap({ url: 'https://noverb.io/mcp', tools: [
        { name: 'documents' }, { name: 'sections' }, { name: 'references' },
      ] }))
      expect(r[0]!.severity).toBe('info')
    })
  })

  describe('operator-declared read-only via tool annotations', () => {
    it('all tools readOnlyHint:true downgrades to info with medium confidence', () => {
      const r = auth001.run(snap({
        url: 'https://docs.acme.com/mcp',
        tools: [
          { name: 'search_docs', annotations: { readOnlyHint: true } },
          { name: 'get_section', annotations: { readOnlyHint: true } },
        ],
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.confidence).toBe('medium')
      expect(r[0]!.title).toMatch(/tool annotations/)
    })

    it('even write-named tools get the downgrade when all annotated read-only', () => {
      // Operator asserts semantics via annotation; ANNOTATIONS-001 handles
      // the name-vs-annotation lie separately.
      const r = auth001.run(snap({
        url: 'https://acme.com/mcp',
        tools: [
          { name: 'create_bookmark', annotations: { readOnlyHint: true } },
          { name: 'delete_cache', annotations: { readOnlyHint: true } },
        ],
      }))
      expect(r[0]!.severity).toBe('info')
    })

    it('does NOT downgrade when any tool has destructiveHint:true', () => {
      const r = auth001.run(snap({
        url: 'https://acme.com/mcp',
        tools: [
          { name: 'search', annotations: { readOnlyHint: true } },
          { name: 'delete', annotations: { readOnlyHint: true, destructiveHint: true } },
        ],
      }))
      expect(r[0]!.severity).not.toBe('info')
    })

    it('does NOT downgrade when any tool lacks annotations', () => {
      const r = auth001.run(snap({
        url: 'https://acme.com/mcp',
        tools: [
          { name: 'search', annotations: { readOnlyHint: true } },
          { name: 'create_order' }, // no annotations
        ],
      }))
      expect(r[0]!.severity).not.toBe('info')
    })

    it('does NOT take the annotation branch when readOnlyHint is not true', () => {
      // Use a write-shaped name so isReadOnlyCatalog can't downgrade either;
      // ensures the annotation branch alone wouldn't fire without true.
      const r = auth001.run(snap({
        url: 'https://acme.com/mcp',
        tools: [
          { name: 'create_order', annotations: { readOnlyHint: false } },
        ],
      }))
      expect(r[0]?.severity).not.toBe('info')
      expect(r[0]?.title ?? '').not.toMatch(/tool annotations/)
    })
  })

  describe('PRM declares no-OAuth posture (RFC 9728)', () => {
    it('Sweepless-style PRM downgrades AUTH-001 to info even with write tools', () => {
      // The signal is the PRM itself, not tool-name shape. A server that
      // conformantly declares no OAuth gets public-by-design treatment.
      const r = auth001.run(snap({
        url: 'https://sweeplessinseattle.com/mcp',
        tools: [{ name: 'request_quote' }, { name: 'submit_cleaning_booking' }],
        oauthProtectedResource: {
          resource: 'https://sweeplessinseattle.com/mcp',
          scopes_supported: [],
          bearer_methods_supported: [],
        },
      }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.confidence).toBe('high')
      expect(r[0]!.title).toMatch(/PRM/)
    })

    it('PRM with authorization_servers does NOT get the downgrade', () => {
      const r = auth001.run(snap({
        url: 'https://acme.com/mcp',
        tools: [{ name: 'create_order' }],
        oauthProtectedResource: {
          authorization_servers: ['https://auth.acme.com'],
          bearer_methods_supported: ['header'],
        },
      }))
      expect(r[0]!.severity).not.toBe('info')
    })
  })

  // A server that advertises OAuth and publishes its catalog: the scan has
  // listed tools, it has not called one. Found on a memory server whose
  // tool calls sit behind sign-in while tools/list is open.
  describe('OAuth advertised, tools/list public', () => {
    const oauth = { oauthAuthServer: { issuer: 'https://x' } }
    const tools = [
      { name: 'memory_recent', annotations: { readOnlyHint: true } },
      { name: 'memory_write' },
      { name: 'request_payout' },
    ]

    it('is medium and says calls were not tested when no tool was called', () => {
      const r = auth001.run(snap({ url: 'https://x', ...oauth, tools }))
      expect(r).toHaveLength(1)
      expect(r[0]!.severity).toBe('medium')
      expect(r[0]!.title).toMatch(/not verified/i)
      expect(r[0]!.evidence).toMatch(/No tool was called/)
      expect(r[0]!.evidence).not.toMatch(/calls succeed/i)
    })

    it('stays medium when the call failed for a reason unrelated to authentication', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'tool-error' as const, isError: true, content: [{ type: 'text', text: 'region_unavailable: services are unavailable in your country.' }] } }
        : t)
      const r = auth001.run(snap({ url: 'https://x', ...oauth, tools: probed }))
      expect(r[0]!.severity).toBe('medium')
      expect(r[0]!.evidence).toMatch(/unrelated to authentication/)
    })

    it('is info when calls without credentials were refused', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'error' as const, reason: 'HTTP 401' } }
        : t)
      const r = auth001.run(snap({ url: 'https://x', ...oauth, tools: probed }))
      expect(r[0]!.severity).toBe('info')
      expect(r[0]!.title).toMatch(/calls require credentials/i)
    })

    it('is info when the tool itself answers with an authentication error', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'tool-error' as const, isError: true, content: [{ type: 'text', text: 'Unauthorized: sign in required' }] } }
        : t)
      expect(auth001.run(snap({ url: 'https://x', ...oauth, tools: probed }))[0]!.severity).toBe('info')
    })

    it('is critical, and says so, when a call without credentials returned a result', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'ok' as const, content: [{ type: 'text', text: '[]' }] } }
        : t)
      const r = auth001.run(snap({ url: 'https://x', ...oauth, tools: probed }))
      expect(r[0]!.severity).toBe('critical')
      expect(r[0]!.evidence).toMatch(/A tool call without credentials returned a result/)
    })

    it('does not count a call made with the user\'s own credentials as anonymous', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'ok' as const, content: [] } }
        : t)
      const r = auth001.run(snap({ url: 'https://x', ...oauth, userAuthHeaderUsed: true, tools: probed }))
      expect(r[0]!.severity).toBe('medium')
    })
  })

  it('is high, not critical, for write tools when no OAuth is advertised and no call was tested', () => {
    const r = auth001.run(snap({ url: 'https://x', tools: [{ name: 'delete_user' }, { name: 'send_payment' }] }))
    expect(r[0]!.severity).toBe('high')
  })

  describe('says only what was observed when no OAuth is advertised', () => {
    const tools = [{ name: 'delete_user' }, { name: 'send_payment' }]

    it('does not claim "no authentication required" when no tool was called', () => {
      const r = auth001.run(snap({ url: 'https://x', tools }))
      expect(r[0]!.title).not.toMatch(/No authentication required/)
      expect(r[0]!.title).toMatch(/Tool list is open/)
      expect(r[0]!.title).toMatch(/calls not tested/)
      expect(r[0]!.evidence).toMatch(/No tool was called/)
      expect(r[0]!.fix).toMatch(/already rejects requests without a key or token/)
    })

    it('uses the same wording for scaffolding-shaped tools', () => {
      const r = auth001.run(snap({ url: 'https://x', tools: [{ name: 'execute_sql' }] }))
      expect(r[0]!.severity).toBe('high')
      expect(r[0]!.title).not.toMatch(/No authentication required/)
      expect(r[0]!.evidence).toMatch(/does not show whether tools\/call asks for a credential/)
    })

    it('claims "no authentication required" once a call without credentials returned a result', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'ok' as const, content: [{ type: 'text', text: '[]' }] } }
        : t)
      const r = auth001.run(snap({ url: 'https://x', tools: probed }))
      expect(r[0]!.severity).toBe('critical')
      expect(r[0]!.title).toBe('No authentication required (server has write tools)')
      expect(r[0]!.fix).toMatch(/^Require OAuth 2\.1/)
    })

    it('says the attempt was inconclusive when a call failed for another reason', () => {
      const probed = tools.map((t, i) => i === 0
        ? { ...t, callProbe: { attempted: true, outcome: 'error' as const, reason: 'HTTP 429 Too Many Requests' } }
        : t)
      const r = auth001.run(snap({ url: 'https://x', tools: probed }))
      expect(r[0]!.evidence).toMatch(/failed for a reason unrelated to authentication/)
    })
  })
})
