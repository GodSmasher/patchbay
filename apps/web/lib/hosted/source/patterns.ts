/**
 * Code patterns that are dangerous in an MCP server, where tool arguments
 * come from a model that may be acting on injected text.
 *
 * These are line-based pattern matches, not data-flow analysis: a hit means
 * "a person should look at this line", not "this is exploitable". Every
 * finding from here is labelled that way. Comments, tests, fixtures and
 * minified lines are skipped.
 */

export interface PatternRule {
  id: string
  severity: 'high' | 'medium'
  title: string
  fix: string
  exts: string[]
  re: RegExp
}

const JS = ['.ts', '.tsx', '.js', '.mjs', '.cjs']
const PY = ['.py']

export const RULES: PatternRule[] = [
  {
    id: 'CODE-001',
    severity: 'high',
    title: 'Shell command built from a variable',
    fix: 'Do not pass tool arguments to a shell. Use execFile/spawn with an argument array (no shell), or subprocess.run([...]) without shell=True, and validate the arguments against an allow-list.',
    exts: JS,
    re: /\b(?:exec|execSync)\s*\(\s*(?:`[^`]*\$\{|[A-Za-z_$][\w$.]*\s*[,)+]|['"][^'"]*['"]\s*\+)|\bshell\s*:\s*true\b/,
  },
  {
    id: 'CODE-001',
    severity: 'high',
    title: 'Shell command built from a variable',
    fix: 'Do not pass tool arguments to a shell. Use subprocess.run([...]) with an argument list and without shell=True, and validate the arguments against an allow-list.',
    exts: PY,
    re: /\bos\.(?:system|popen)\s*\(\s*(?:f['"]|[A-Za-z_][\w.]*\s*[,)+%]|['"][^'"]*['"]\s*(?:\+|%|\.format))|\bsubprocess\.\w+\([^)]*shell\s*=\s*True/,
  },
  {
    id: 'CODE-002',
    severity: 'high',
    title: 'Code evaluated at run time',
    fix: 'Remove eval / new Function / exec. Parse the input as data (JSON.parse, ast.literal_eval) or map it to a fixed set of operations.',
    exts: JS,
    re: /(?<![\w.$])eval\s*\(\s*[^'"`)\s]|\bnew\s+Function\s*\(/,
  },
  {
    id: 'CODE-002',
    severity: 'high',
    title: 'Code evaluated at run time',
    fix: 'Remove eval / exec. Parse the input as data (json.loads, ast.literal_eval) or map it to a fixed set of operations.',
    exts: PY,
    re: /(?<![\w.])(?:eval|exec)\s*\(\s*[^'")\s]/,
  },
  {
    id: 'CODE-003',
    severity: 'medium',
    title: 'Unsafe deserialisation',
    fix: 'Do not unpickle or yaml.load data that a tool call can influence. Use json, or yaml.safe_load.',
    exts: PY,
    re: /\bpickle\.loads?\s*\(|\byaml\.load\s*\((?![^)]*Loader\s*=\s*(?:yaml\.)?SafeLoader)/,
  },
  {
    id: 'CODE-004',
    severity: 'medium',
    title: 'TLS certificate verification switched off',
    fix: 'Keep certificate verification on. For a private CA, add the CA certificate instead of disabling verification.',
    exts: [...JS, ...PY],
    re: /\brejectUnauthorized\s*:\s*false\b|NODE_TLS_REJECT_UNAUTHORIZED\s*['"\]]*\s*=\s*['"]?0|\bverify\s*=\s*False\b/,
  },
]

export interface PatternHit {
  rule: PatternRule
  path: string
  line: number
  text: string
}

const TEST_PATH_RE = /(^|\/)(__tests__|__fixtures__|__mocks__|tests?|fixtures?|examples?|docs?|spec|scripts?)(\/|$)|\.(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.py$/i
const COMMENT_RE = /^\s*(?:\/\/|#|\*|\/\*|"""|''')/
const MAX_HITS = 80
const MAX_PER_FILE_AND_RULE = 3

export function scanPatterns(files: Array<{ path: string; text: string }>): PatternHit[] {
  const hits: PatternHit[] = []
  for (const file of files) {
    if (TEST_PATH_RE.test(file.path)) continue
    const dot = file.path.lastIndexOf('.')
    const ext = dot >= 0 ? file.path.slice(dot).toLowerCase() : ''
    const rules = RULES.filter((r) => r.exts.includes(ext))
    if (rules.length === 0) continue
    const perRule = new Map<string, number>()
    const lines = file.text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!
      if (line.length > 400 || COMMENT_RE.test(line)) continue
      for (const rule of rules) {
        if ((perRule.get(rule.id) ?? 0) >= MAX_PER_FILE_AND_RULE || !rule.re.test(line)) continue
        perRule.set(rule.id, (perRule.get(rule.id) ?? 0) + 1)
        hits.push({ rule, path: file.path, line: i + 1, text: line.trim().slice(0, 200) })
        if (hits.length >= MAX_HITS) return hits
      }
    }
  }
  return hits
}
