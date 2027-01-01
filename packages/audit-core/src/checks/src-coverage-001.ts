import type { Check, CheckOutput, SourceLanguageSeen } from '../types'
import { READABLE_SOURCE_LANGUAGES } from '../probe/source-languages'

/**
 * Methodology metadata. This is a scanner-side coverage diagnostic, not a
 * vulnerability on the target, so it stays out of the published risk matrix
 * like PROBE-001.
 */
export const METADATA = {
  id: 'SRC-COVERAGE-001',
  category: 'Diagnostic',
  primarySource: 'patchbay-original: source-language coverage diagnostic (not a vulnerability)',
  confidence: 'HIGH',
  published: false,
} as const

const AUDIT_HINT: Record<string, string> = {
  Rust: 'Run `cargo clippy` and `cargo audit` alongside patchbay.',
  Go: 'Run `go vet` and `govulncheck` alongside patchbay.',
}

/**
 * A handful of files in an otherwise readable repo is noise, not a coverage
 * gap. One shell script and one SQL file beside a TypeScript codebase should
 * not add a note to every scan.
 */
const SMALL_LANGUAGE_FILE_LIMIT = 5

/**
 * SRC-COVERAGE-001: one info finding that lists the source languages seen by
 * the directory probe that the working-tree source checks cannot read.
 *
 * Before this check, a Rust or Go repository produced no source findings
 * because its files were skipped before they were opened, and the report
 * said "all clean". Clean and not checked are different answers. Info
 * severity keeps the finding out of the score.
 *
 * Languages with only a handful of files are left out when the readable
 * source files outnumber all unread files. When unread files are at least
 * half the source tree, every unread language is listed; a small repo with
 * most of its code unread must not look clean.
 */
export const srcCoverage001: Check = {
  id: 'SRC-COVERAGE-001',
  severity: 'info',
  title: 'Source checks did not run on unread source languages',
  run: (snapshot): CheckOutput[] => {
    const coverage = snapshot.directory?.sourceLanguages
    if (!coverage || coverage.seen.length === 0) return []

    const readable = new Set(coverage.readable)
    const seen = [...coverage.seen].sort(
      (a, b) => b.files - a.files || a.language.localeCompare(b.language),
    )
    const allUnread = seen.filter((entry) => !readable.has(entry.language))
    if (allUnread.length === 0) return []

    const totalFiles = seen.reduce((sum, entry) => sum + entry.files, 0)
    const unreadFiles = allUnread.reduce((sum, entry) => sum + entry.files, 0)
    const readableFiles = totalFiles - unreadFiles
    const unread = unreadFiles >= readableFiles
      ? allUnread
      : allUnread.filter((entry) => entry.files > SMALL_LANGUAGE_FILE_LIMIT)
    if (unread.length === 0) return []

    const readableSeen = seen.filter((entry) => readable.has(entry.language))
    const seenList = seen.map(describeLanguage).join(', ')
    const readableList = readableSeen.length > 0
      ? readableSeen.map(describeLanguage).join(', ')
      : 'none'
    const unreadList = unread.map(describeLanguage).join(', ')
    const unreadNames = formatList(unread.map((entry) => entry.language))
    const supportedList = formatList([...READABLE_SOURCE_LANGUAGES])
    const share = totalFiles > 0 ? Math.round((unreadFiles / totalFiles) * 100) : 0
    // The languages left out for being small still count in the unread total, so the
    // remainder is named on its own line: a total that the listed languages cannot add
    // up to reads as an arithmetic mistake.
    const small = allUnread.filter((entry) => !unread.includes(entry))
    const smallFiles = small.reduce((sum, entry) => sum + entry.files, 0)
    const smallShare = totalFiles > 0 ? Math.round((smallFiles / totalFiles) * 100) : 0
    const details = [
      ...unread.map((entry) => {
        const entryShare = totalFiles > 0 ? Math.round((entry.files / totalFiles) * 100) : 0
        const examples = entry.examples.length > 0
          ? ` Examples: ${entry.examples.map((p) => `\`${p}\``).join(', ')}.`
          : ''
        return `- ${entry.language}: ${entry.files} ${entry.language} source ` +
          `${entry.files === 1 ? 'file' : 'files'} (${entryShare}% of ${totalFiles} ` +
          `source ${totalFiles === 1 ? 'file' : 'files'}).${examples}`
      }),
      ...(smallFiles > 0
        ? [`- other: ${smallFiles} unread source ${smallFiles === 1 ? 'file' : 'files'} ` +
          `(${smallShare}% of ${totalFiles} source ${totalFiles === 1 ? 'file' : 'files'}) in ` +
          `${small.length} ${small.length === 1 ? 'language' : 'languages'} below the ` +
          `${SMALL_LANGUAGE_FILE_LIMIT}-file cutoff.`]
        : []),
    ].join('\n')
    const evidence = [
      `Source checks did not run on ${unreadNames}. The directory probe saw ${unreadFiles} ` +
        `unread source ${unreadFiles === 1 ? 'file' : 'files'} out of ${totalFiles} source ` +
        `${totalFiles === 1 ? 'file' : 'files'} (${share}%).\n${details}`,
      `Languages seen: ${seenList}. Read by the working-tree source checks: ${readableList}. ` +
        `Not read: ${unreadList}.`,
      `Working-tree source checks parse ${supportedList}. Files in ${unreadNames} are skipped ` +
        `before their contents are inspected, so those checks do not cover ` +
        `${unread.length === 1 ? 'that language' : 'those languages'}. A report with no source ` +
        `findings does not mean the ${unreadNames} code is clean.`,
    ].join('\n')
    const hints = unread
      .map((entry) => AUDIT_HINT[entry.language])
      .filter((hint): hint is string => Boolean(hint))
    const analysis = unread.length === 1
      ? `run the ${unread[0]!.language} ecosystem's own static analysis alongside patchbay.`
      : 'run each language\'s own static analysis alongside patchbay.'
    const fix = [
      'This is a coverage note, not a defect, and it does not change the score.',
      ...hints,
      `patchbay's working-tree source checks only parse ${supportedList}. If you want them to ` +
        `inspect this code, keep the MCP server implementation in one of those languages, or ` +
        analysis,
    ].join(' ')
    return [{
      id: 'SRC-COVERAGE-001',
      severity: 'info',
      confidence: 'high',
      title: `Source checks did not run on ${unreadNames}`,
      evidence,
      fix,
      docsUrl: 'https://patchbay-mcp.dev/audit/docs/src-coverage-001',
    }]
  },
}

function describeLanguage(entry: SourceLanguageSeen): string {
  return `${entry.language} (${entry.files} ${entry.files === 1 ? 'file' : 'files'})`
}

function formatList(items: string[]): string {
  if (items.length === 0) return ''
  if (items.length === 1) return items[0]!
  if (items.length === 2) return `${items[0]} and ${items[1]}`
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}
