/**
 * Shared secret detectors used by the directory walk (current-tree
 * SECRET-001 hits) and the git-history scan (SRC-GIT-SECRET-001).
 *
 * Real OpenAI keys are `sk-<48 chars of base62>` or `sk-proj-<base62>`;
 * they NEVER contain hyphens or underscores in the secret portion. The
 * older `/\bsk-[A-Za-z0-9_-]{20,}\b/g` happily matched product URL
 * slugs like `sk-ct-sys-9222976908814636794` and variable names like
 * `sk-live-secret-material`. The body is no-dash, 40+ chars.
 */
export const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'openai-key', re: /\bsk-(?:proj-)?[A-Za-z0-9]{40,}\b/g },
  { name: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'github-token', re: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { name: 'slack-bot-token', re: /\bxoxb-\d{10,}-\d{10,}-[A-Za-z0-9]{20,}\b/g },
  { name: 'generic-hex-secret', re: /(?:key|token|secret|password)\s*[:=]\s*['"][A-Fa-f0-9]{32,}['"]/g },
]

/**
 * Suppresses obvious placeholders and test fixtures. Applied to every raw
 * match before it becomes a finding.
 */
export const EXAMPLE_PATTERNS: RegExp[] = [
  /example/i, /sample/i, /dummy/i, /placeholder/i,
  /your[-_][a-z0-9_-]*(key|token|secret)/i,
  /xxxx|xxxxxx|aaaaaa|bbbbbb|000000/i, /test[-_]?(key|token)/i, /fake[-_]?/i,
  /fixture/i, /mock/i, /must[-_]?not[-_]?surface/i,
  /^sk-(xxx|example|test|dummy|aaaa)/i,
  // Sequential-alphabet placeholders: 16+ consecutive letters is a
  // strong placeholder signal (README snippets, API-docs examples,
  // golden-corpus fixtures all use these). We don't match on 10 digits
  // alone — API form-response tokens such as `xoxb-1234567890-...` are
  // real IDs and the form-detect regex already handles those.
  /ABCDEFGHIJKLMNOP|abcdefghijklmnop/,
]

export function isExample(match: string): boolean {
  return EXAMPLE_PATTERNS.some((re) => re.test(match))
}

/**
 * Redact a raw match for display: keep the first 8 chars, then append
 * `…<len>`. Used when a finding needs to carry enough identifier for a
 * reader to locate the exposed value in their history, without the
 * report itself leaking the full secret.
 */
export function redact(match: string): string {
  const prefix = match.slice(0, 8)
  return `${prefix}…(${match.length}ch)`
}
