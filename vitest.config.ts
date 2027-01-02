import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // apps/web imports its own files as `@/...` (tsconfig paths).
  resolve: { alias: { '@': fileURLToPath(new URL('./apps/web', import.meta.url)) } },
  test: {
    include: ['packages/**/src/**/*.test.ts', 'scripts/**/*.test.ts', 'apps/web/lib/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'packages/agent/src/fixtures/**'],
    environment: 'node',
  },
})
