#!/usr/bin/env node
// Entry point for the `patchbay-audit` binary. npm installs the bin as a
// symlink, which breaks any "am I the entry module" check that compares
// import.meta.url against process.argv[1] (resolve() does not follow the
// symlink, and Windows adds a path-case mismatch on top). So keep this
// file minimal and call main() unconditionally; cli.ts is importable for
// tests and does not auto-run.
import { main } from './cli'

main().catch((error) => {
  process.stderr.write(`patchbay-audit: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
})
