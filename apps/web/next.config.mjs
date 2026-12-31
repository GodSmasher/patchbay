import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// One .env.local at the repo root serves the CLI and the web app.
const rootEnv = fileURLToPath(new URL('../../.env.local', import.meta.url))
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv)

/** @type {import('next').NextConfig} */
const nextConfig = {
  // @patchbay-nebius/agent now ships compiled ESM in dist/, so transpilePackages is no
  // longer necessary. Keeping it would pull esbuild (a runtime dep of the preflight
  // syntax check) through webpack's loaders and crash the build.
  poweredByHeader: false,
  // Builds made after the launch (1 Jan 2027, 00:00 US Eastern) render the
  // live state into the HTML. See lib/launch.tsx.
  env: { NEXT_PUBLIC_LAUNCHED: Date.now() >= Date.UTC(2027, 0, 1, 5, 0, 0) ? '1' : '' },
  // The scanner is the front page. Its documentation keeps the /audit
  // prefix every CLI version links to: the CLI emits /audit/docs/<check-id>
  // and /audit/api/report; both are served by the existing /docs and
  // /api/report handlers via rewrite, with no file moves.
  //
  // The CLI's post-audit CTA has pointed at /fix since 0.1.0, and that route
  // never existed. Temporary redirect so every installed CLI version lands on
  // the scanner (and its Watch signup) until a dedicated /fix page ships.
  async redirects() {
    return [{ source: '/fix', destination: '/scan?ref=cli', permanent: false }]
  },
  async rewrites() {
    return [
      { source: '/audit/docs/:id', destination: '/docs/:id' },
      { source: '/audit/api/report', destination: '/api/report' },
    ]
  },
  // "standalone" produces a self-contained server + minimal node_modules in .next/standalone,
  // which the Docker image copies as its only runtime payload. ~90 MB instead of ~500 MB.
  output: 'standalone',
  // Both options left `experimental` in Next 15.
  serverExternalPackages: ['esbuild', '@patchbay-nebius/agent'],
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  webpack: (config, { isServer }) => {
    // esbuild is a Node binary dep of @patchbay-nebius/agent; webpack must leave it as a
    // runtime import or it tries to bundle the native platform fallbacks.
    if (isServer) {
      const externals = Array.isArray(config.externals) ? config.externals : [config.externals].filter(Boolean)
      externals.push({ esbuild: 'commonjs esbuild' })
      config.externals = externals
    }
    return config
  },
}

export default nextConfig
