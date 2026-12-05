import { describe, expect, it } from 'vitest'
import { diffRepo, type RepoFinding } from './analyze'
import { parsePackageLock, parseRequirements, toVulnerability } from './deps'
import { scanPatterns } from './patterns'

describe('parsePackageLock', () => {
  it('reads lockfile v3, skips dev packages, links and the root', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app', version: '1.0.0' },
        'node_modules/express': { version: '4.17.1' },
        'node_modules/express/node_modules/qs': { version: '6.7.0' },
        'node_modules/@scope/pkg': { version: '2.0.0' },
        'node_modules/vitest': { version: '1.0.0', dev: true },
        'node_modules/local': { link: true },
      },
    })
    expect(parsePackageLock(lock, 'package-lock.json').map((d) => `${d.name}@${d.version}`).sort()).toEqual(['@scope/pkg@2.0.0', 'express@4.17.1', 'qs@6.7.0'])
  })
  it('reads lockfile v1 including nested dependencies', () => {
    const lock = JSON.stringify({ dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } }, c: { version: '3.0.0', dev: true } } })
    expect(parsePackageLock(lock, 'package-lock.json').map((d) => d.name).sort()).toEqual(['a', 'b'])
  })
  it('returns nothing for broken JSON', () => {
    expect(parsePackageLock('{not json', 'package-lock.json')).toEqual([])
  })
})

describe('parseRequirements', () => {
  it('reads pinned lines and ignores everything it cannot pin', () => {
    const text = ['requests==2.19.0', 'Flask[async]==2.0.1 ; python_version > "3.8"  # web', 'numpy>=1.20', '-r other.txt', 'Typing_Extensions==4.0.0', ''].join('\n')
    expect(parseRequirements(text, 'requirements.txt').map((d) => `${d.name}@${d.version}`)).toEqual(['requests@2.19.0', 'flask@2.0.1', 'typing-extensions@4.0.0'])
  })
})

describe('toVulnerability', () => {
  const dep = { ecosystem: 'npm' as const, name: 'qs', version: '6.7.0', file: 'package-lock.json' }
  it('takes severity and the fixed version for this package from the advisory', () => {
    const v = toVulnerability(
      { id: 'GHSA-x', summary: 'Prototype pollution', database_specific: { severity: 'HIGH' }, affected: [{ package: { name: 'other', ecosystem: 'npm' }, ranges: [{ events: [{ fixed: '9.9.9' }] }] }, { package: { name: 'qs', ecosystem: 'npm' }, ranges: [{ events: [{ fixed: '6.7.3' }] }] }] },
      dep,
    )
    expect(v).toEqual({ id: 'GHSA-x', summary: 'Prototype pollution', severity: 'high', fixed: '6.7.3' })
  })
  it('treats an advisory without a severity as medium', () => {
    expect(toVulnerability({ id: 'OSV-1' }, dep).severity).toBe('medium')
  })
})

describe('scanPatterns', () => {
  const hit = (path: string, text: string) => scanPatterns([{ path, text }]).map((h) => `${h.rule.id}:${h.line}`)

  it('flags shell commands built from variables, not constant ones', () => {
    expect(hit('src/tools/run.ts', 'execSync(`pandoc ${args.file}`)')).toEqual(['CODE-001:1'])
    expect(hit('src/tools/run.ts', 'exec(command, cb)')).toEqual(['CODE-001:1'])
    expect(hit('src/tools/run.ts', 'spawn("sh", ["-c", cmd], { shell: true })')).toEqual(['CODE-001:1'])
    expect(hit('src/tools/run.ts', 'execSync("git status")')).toEqual([])
    expect(hit('src/tools/run.ts', 'execFile("git", ["status"])')).toEqual([])
    expect(hit('server.py', 'subprocess.run(cmd, shell=True)')).toEqual(['CODE-001:1'])
    expect(hit('server.py', 'os.system(f"convert {path}")')).toEqual(['CODE-001:1'])
    expect(hit('server.py', 'subprocess.run(["git", "status"])')).toEqual([])
  })
  it('flags eval and new Function, not methods that merely end in eval', () => {
    expect(hit('a.js', 'const r = eval(expr)')).toEqual(['CODE-002:1'])
    expect(hit('a.js', 'const f = new Function("a", body)')).toEqual(['CODE-002:1'])
    expect(hit('a.js', 'redis.eval(script, 0)')).toEqual([])
    expect(hit('a.py', 'result = eval(expression)')).toEqual(['CODE-002:1'])
    expect(hit('a.py', 'model.eval()')).toEqual([])
  })
  it('flags unsafe deserialisation and disabled TLS checks', () => {
    expect(hit('a.py', 'data = pickle.loads(blob)')).toEqual(['CODE-003:1'])
    expect(hit('a.py', 'cfg = yaml.load(text)')).toEqual(['CODE-003:1'])
    expect(hit('a.py', 'cfg = yaml.load(text, Loader=yaml.SafeLoader)')).toEqual([])
    expect(hit('a.py', 'requests.get(url, verify=False)')).toEqual(['CODE-004:1'])
    expect(hit('a.ts', 'new Agent({ rejectUnauthorized: false })')).toEqual(['CODE-004:1'])
  })
  it('skips comments, tests and other file types', () => {
    expect(hit('a.js', '// eval(expr) would be bad')).toEqual([])
    expect(hit('src/__tests__/a.test.js', 'eval(expr)')).toEqual([])
    expect(hit('tests/test_run.py', 'os.system(f"x {y}")')).toEqual([])
    expect(hit('README.md', 'eval(expr)')).toEqual([])
  })
  it('caps hits per file and rule', () => {
    expect(hit('a.js', Array(10).fill('eval(x)').join('\n'))).toHaveLength(3)
  })
})

describe('diffRepo', () => {
  const f = (key: string, kind: RepoFinding['kind'], severity: RepoFinding['severity']): RepoFinding => ({ key, id: key, kind, severity, title: key, evidence: '', fix: '', needsReview: false })
  const dep = f('DEP|qs', 'dependency', 'high')
  const code = f('CODE|a', 'code', 'high')
  const low = f('CODE|b', 'code', 'low')

  it('reports new and fixed findings, and is worse only for medium and above', () => {
    expect(diffRepo([dep], [dep, code])).toMatchObject({ newFindings: [code], fixed: [], worse: true })
    expect(diffRepo([dep, code], [dep])).toMatchObject({ newFindings: [], fixed: [code], worse: false })
    expect(diffRepo([dep], [dep, low]).worse).toBe(false)
  })
  it('leaves dependencies out when the lookup did not run in one of the scans', () => {
    // osv.dev was down: the advisory is missing, which is not a fix…
    expect(diffRepo([dep, code], [code], false)).toMatchObject({ newFindings: [], fixed: [], worse: false })
    // …and when it is back, the same advisory is not news.
    expect(diffRepo([code], [dep, code], false)).toMatchObject({ newFindings: [], fixed: [], worse: false })
  })
})
