import { describe, expect, it } from 'vitest'
import { auditSnapshot } from './index'
import type { TargetSnapshot } from './types'

describe('auditSnapshot', () => {
  it('aggregates findings and sorts by severity', () => {
    const snap: TargetSnapshot = {
      kind: 'remote-url',
      target: 'https://x',
      capturedAt: '',
      remote: {
        url: 'https://x',
        reachable: true,
        usesTls: true,
        initializeOk: true,
        toolsListOk: true,
        authRequired: false,
        acceptedAuthHeader: 'none',
        transport: 'streamable-http',
        tools: [{ name: 'get_user' }, { name: 'delete_user' }],
        rawErrors: [],
      },
    }
    const report = auditSnapshot(snap)
    expect(report.findings[0]!.severity).toBe('critical')
    expect(report.summary.critical).toBeGreaterThanOrEqual(1)
  })

  it('returns zero findings on a clean snapshot', () => {
    const snap: TargetSnapshot = {
      kind: 'remote-url',
      target: 'https://x/mcp',
      capturedAt: '',
      remote: {
        url: 'https://x/mcp',
        reachable: true,
        usesTls: true,
        initializeOk: true,
        toolsListOk: false,
        authRequired: true,
        acceptedAuthHeader: 'none',
        transport: 'streamable-http',
        tools: [],
        oauthAuthServer: {
          issuer: 'https://x',
          registration_endpoint: 'https://x/register',
          client_id_metadata_document_supported: true,
          code_challenge_methods_supported: ['S256'],
          resource_indicators_supported: true,
          authorization_response_iss_parameter_supported: true,
          grant_types_supported: [
            'authorization_code',
            'refresh_token',
            'urn:ietf:params:oauth:grant-type:token-exchange',
          ],
          token_endpoint_auth_methods_supported: ['client_secret_basic'],
          revocation_endpoint: 'https://x/revoke',
        },
        oauthProtectedResource: {
          resource: 'https://x/mcp',
          authorization_servers: ['https://x'],
        },
        originValidation: 'strict',
        rawErrors: [],
      },
    }
    const report = auditSnapshot(snap)
    expect(report.findings).toEqual([])
  })
})
