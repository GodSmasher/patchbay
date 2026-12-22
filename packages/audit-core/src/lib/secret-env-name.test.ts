import { describe, expect, it } from 'vitest'
import { looksLikeSecretEnvName } from './secret-env-name'

describe('looksLikeSecretEnvName', () => {
  it('keeps names that hold a credential', () => {
    for (const n of ['AUTH_TOKEN', 'API_KEY', 'NOTION_TOKEN', 'CLIENT_SECRET', 'DB_PASSWORD', 'AWS_SECRET_ACCESS_KEY', 'AWS_ACCESS_KEY_ID', 'PRIVATE_KEY_PATH', 'TOKEN_FILE', 'JWT_SECRET', 'SIGNING_KEY', 'ENCRYPTION_KEY', 'REFRESH_TOKEN']) {
      expect(looksLikeSecretEnvName(n), n).toBe(true)
    }
  })
  it('drops switches and settings that only mention a credential', () => {
    // First two are from the 17-repo run (Notion and GitHub MCP servers).
    for (const n of ['ENABLE_TOKEN_PASSTHROUGH', 'GH_AW_GITHUB_TOKEN_SOURCE', 'USE_API_KEY', 'REQUIRE_TOKEN', 'TOKEN_URL', 'TOKEN_ENDPOINT', 'API_KEY_HEADER', 'TOKEN_TTL', 'TOKEN_EXPIRES_IN', 'JWT_SECRET_ALGORITHM', 'TOKEN_AUDIENCE', 'KEY_PREFIX', 'TOKEN_TYPE']) {
      expect(looksLikeSecretEnvName(n), n).toBe(false)
    }
  })
  it('drops model-token limits and data keys', () => {
    for (const n of ['MAX_TOKENS', 'MAX_OUTPUT_TOKENS', 'OPENAI_MAX_TOKENS', 'TOKENS_PER_MINUTE', 'TOKEN_LIMIT', 'TOKEN_BUDGET', 'CACHE_KEY', 'PARTITION_KEY', 'IDEMPOTENCY_KEY']) {
      expect(looksLikeSecretEnvName(n), n).toBe(false)
    }
  })
  it('ignores names without a credential word', () => {
    for (const n of ['PORT', 'NODE_ENV', 'DATABASE_URL', 'LOG_LEVEL']) expect(looksLikeSecretEnvName(n), n).toBe(false)
  })
})
