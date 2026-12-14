import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/cli.ts', 'src/bin.ts'],
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  dts: false,
  clean: true,
  sourcemap: true,
  outDir: 'dist',
})
