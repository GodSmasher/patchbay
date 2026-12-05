/**
 * Minimal PEP 440 implementation: parse a release version, compare two
 * releases, decide whether a specifier admits a vulnerable range.
 *
 * Not a full PEP 440 — we don't model local versions (`+local` is
 * stripped for comparison, which matches PyPI's install-time behaviour),
 * and arbitrary equality `===` is treated as literal-equal on the raw
 * string. Pre-releases sort below their release per the spec: `1.27.2rc1
 * < 1.27.2`.
 *
 * We only need enough to answer one question per spec: does this
 * specifier admit at least one version inside the vulnerable range?
 */

export interface Pep440Version {
  epoch: number
  release: number[]
  pre?: { label: 'a' | 'b' | 'rc'; n: number }
  post?: number
  dev?: number
  local?: string
}

const PRE_ORDER: Record<string, number> = { a: 0, b: 1, rc: 2 }

export function parsePep440(input: string): Pep440Version | null {
  const s = input.trim().replace(/^v/i, '')
  // epoch N! release (.N)* [{a|b|c|rc|alpha|beta|pre|preview}N] [.postN] [.devN] [+local]
  const m = s.match(
    /^(?:(\d+)!)?(\d+(?:\.\d+)*)(?:[-_.]?(a|b|c|rc|alpha|beta|pre|preview)[-_.]?(\d*))?(?:[-_.]?post[-_.]?(\d+))?(?:[-_.]?dev[-_.]?(\d+))?(?:\+([A-Za-z0-9.]+))?$/i,
  )
  if (!m) return null
  const epoch = m[1] ? parseInt(m[1], 10) : 0
  const release = m[2]!.split('.').map((x) => parseInt(x, 10))
  const v: Pep440Version = { epoch, release }
  if (m[3]) {
    const raw = m[3].toLowerCase()
    const label = raw === 'alpha' ? 'a' : raw === 'beta' ? 'b' : raw === 'c' || raw === 'pre' || raw === 'preview' ? 'rc' : (raw as 'a' | 'b' | 'rc')
    v.pre = { label, n: m[4] ? parseInt(m[4], 10) : 0 }
  }
  if (m[5]) v.post = parseInt(m[5], 10)
  if (m[6]) v.dev = parseInt(m[6], 10)
  if (m[7]) v.local = m[7]
  return v
}

/** Returns negative / zero / positive like Array.sort. Local segment is ignored. */
export function comparePep440(a: Pep440Version, b: Pep440Version): number {
  if (a.epoch !== b.epoch) return a.epoch - b.epoch
  const len = Math.max(a.release.length, b.release.length)
  for (let i = 0; i < len; i++) {
    const av = a.release[i] ?? 0
    const bv = b.release[i] ?? 0
    if (av !== bv) return av - bv
  }
  // release equal → order: dev < pre < release < post
  // 1.0.dev1 < 1.0a1 < 1.0rc1 < 1.0 < 1.0.post1
  const aw = weight(a)
  const bw = weight(b)
  if (aw !== bw) return aw - bw
  if (a.pre && b.pre) {
    const al = PRE_ORDER[a.pre.label]!
    const bl = PRE_ORDER[b.pre.label]!
    if (al !== bl) return al - bl
    if (a.pre.n !== b.pre.n) return a.pre.n - b.pre.n
  }
  const ap = a.post ?? 0
  const bp = b.post ?? 0
  if (ap !== bp) return ap - bp
  const ad = a.dev ?? 0
  const bd = b.dev ?? 0
  return ad - bd
}

function weight(v: Pep440Version): number {
  if (v.dev !== undefined && !v.pre && v.post === undefined) return 0 // devN
  if (v.pre) return 1 // preN (with or without devN; the dev tiebreak comes after)
  if (v.post !== undefined) return 3 // postN
  return 2 // release
}

/**
 * Decide whether a PEP 440 specifier (e.g. `>=1.27.2`, `~=1.27`, `>=1.0,<2`,
 * `==1.25.*`, `===1.27.2`, `1.27.2` as a Poetry bare spec) admits at least
 * one version inside the vulnerable range [vulnLow, vulnHighInclusive).
 *
 * Multiple comma-separated clauses are AND'd per PEP 440. OR shapes
 * (none in PEP 440, but we accept `||` for forward-compat) are OR'd.
 *
 * Returns 'yes' / 'no' / 'unparseable'. 'unparseable' is the caller's
 * cue to roll this spec into the aggregated info finding rather than
 * flag it high.
 */
export function pep440AdmitsRange(
  spec: string,
  vulnLow: string, // inclusive
  vulnHighExclusive: string, // exclusive upper bound; vuln admits [low, high)
): 'yes' | 'no' | 'unparseable' {
  const raw = spec.trim()
  if (!raw) return 'unparseable' // unpinned
  if (raw === '*' || /^latest$/i.test(raw)) return 'unparseable'
  const lowV = parsePep440(vulnLow)
  const highV = parsePep440(vulnHighExclusive)
  if (!lowV || !highV) return 'unparseable'

  // Try each OR alternative; any match wins.
  for (const alt of raw.split('||')) {
    const result = evalPep440Alt(alt.trim(), lowV, highV)
    if (result === 'yes') return 'yes'
    if (result === 'unparseable') return 'unparseable'
  }
  return 'no'
}

function evalPep440Alt(alt: string, lowV: Pep440Version, highV: Pep440Version): 'yes' | 'no' | 'unparseable' {
  // Poetry bare (e.g. "1.27.2" with no operator) = caret shape per
  // poetry docs: ^1.27.2 = >=1.27.2 <2.0.0. We treat a bare version as
  // Poetry-caret because this helper is only called with Python specs
  // from pyproject.toml / requirements files; pip never accepts a bare
  // spec.
  if (/^\d/.test(alt)) {
    const v = parsePep440(alt)
    if (!v) return 'unparseable'
    // ^X.Y.Z: >=X.Y.Z, <X+1.0.0 (assuming X>0)
    const low = v
    const upper: Pep440Version = { epoch: 0, release: [(v.release[0] ?? 0) + 1, 0, 0] }
    return rangeAdmitsVuln(low, false, upper, true, lowV, highV)
  }
  // Split on commas; each clause AND'd.
  let lo: Pep440Version | null = null
  let loInclusive = true
  let hi: Pep440Version | null = null
  let hiInclusive = true
  let hiExclusive = false
  let loExclusive = false
  const literalEqNormalised: Pep440Version[] = []
  for (const rawClause of alt.split(',')) {
    const clause = rawClause.trim()
    if (!clause) continue
    const m = clause.match(/^(===|==|!=|<=|>=|<|>|~=|\^)\s*(\S+)$/)
    if (!m) return 'unparseable'
    const op = m[1]!
    const rhsRaw = m[2]!
    if (op === '===') {
      // arbitrary string equality — treat as literal and match only if
      // the parsed rhs falls in the vuln range
      const v = parsePep440(rhsRaw)
      if (!v) return 'no'
      literalEqNormalised.push(v)
      continue
    }
    if (op === '!=') continue // over-approximate: ignore
    if (op === '==') {
      // wildcard: 1.25.* means >=1.25.0, <1.26.0
      if (rhsRaw.endsWith('.*')) {
        const base = rhsRaw.slice(0, -2)
        const v = parsePep440(base)
        if (!v) return 'unparseable'
        const nextSeg = [...v.release]
        nextSeg[nextSeg.length - 1] = (nextSeg[nextSeg.length - 1] ?? 0) + 1
        const upperV: Pep440Version = { epoch: v.epoch, release: nextSeg }
        return rangeAdmitsVuln(v, false, upperV, true, lowV, highV)
      }
      const v = parsePep440(rhsRaw)
      if (!v) return 'unparseable'
      literalEqNormalised.push(v)
      continue
    }
    const rhs = parsePep440(rhsRaw)
    if (!rhs) return 'unparseable'
    if (op === '>=') {
      if (!lo || comparePep440(rhs, lo) > 0) { lo = rhs; loInclusive = true; loExclusive = false }
    } else if (op === '>') {
      if (!lo || comparePep440(rhs, lo) >= 0) { lo = rhs; loInclusive = false; loExclusive = true }
    } else if (op === '<=') {
      if (!hi || comparePep440(rhs, hi) < 0) { hi = rhs; hiInclusive = true; hiExclusive = false }
    } else if (op === '<') {
      if (!hi || comparePep440(rhs, hi) <= 0) { hi = rhs; hiInclusive = false; hiExclusive = true }
    } else if (op === '~=') {
      // ~=X.Y → >=X.Y, <X+1 ; ~=X.Y.Z → >=X.Y.Z, <X.Y+1
      if (rhs.release.length < 2) return 'unparseable'
      const upperSeg = [...rhs.release]
      upperSeg.pop()
      upperSeg[upperSeg.length - 1] = (upperSeg[upperSeg.length - 1] ?? 0) + 1
      const upperV: Pep440Version = { epoch: rhs.epoch, release: upperSeg }
      if (!lo || comparePep440(rhs, lo) > 0) { lo = rhs; loInclusive = true; loExclusive = false }
      if (!hi || comparePep440(upperV, hi) < 0) { hi = upperV; hiInclusive = false; hiExclusive = true }
    } else if (op === '^') {
      // Poetry caret
      const majorIdx = rhs.release.findIndex((x) => x > 0)
      const idx = majorIdx === -1 ? 0 : majorIdx
      const upperSeg = [...rhs.release.map((_, i) => (i === idx ? (rhs.release[i] ?? 0) + 1 : 0))]
      const upperV: Pep440Version = { epoch: rhs.epoch, release: upperSeg }
      if (!lo || comparePep440(rhs, lo) > 0) { lo = rhs; loInclusive = true; loExclusive = false }
      if (!hi || comparePep440(upperV, hi) < 0) { hi = upperV; hiInclusive = false; hiExclusive = true }
    }
  }
  if (literalEqNormalised.length > 0) {
    // == on a single value overrides any other bound
    for (const v of literalEqNormalised) {
      if (versionInVulnRange(v, lowV, highV)) return 'yes'
    }
    return 'no'
  }
  if (!lo && !hi) return 'unparseable'
  return rangeAdmitsVuln(
    lo ?? { epoch: 0, release: [0] },
    loExclusive,
    hi ?? { epoch: 99, release: [99, 99] },
    hiExclusive,
    lowV,
    highV,
  )
}

function versionInVulnRange(v: Pep440Version, vulnLow: Pep440Version, vulnHighExclusive: Pep440Version): boolean {
  return comparePep440(v, vulnLow) >= 0 && comparePep440(v, vulnHighExclusive) < 0
}

function rangeAdmitsVuln(
  lo: Pep440Version, _loExclusive: boolean,
  hi: Pep440Version, hiExclusive: boolean,
  vulnLow: Pep440Version, vulnHighExclusive: Pep440Version,
): 'yes' | 'no' {
  // Range is [lo, hi] or [lo, hi). Vuln is [vulnLow, vulnHighExclusive).
  // They overlap iff lo < vulnHighExclusive AND (hiExclusive ? hi > vulnLow : hi >= vulnLow).
  if (comparePep440(lo, vulnHighExclusive) >= 0) return 'no'
  if (hiExclusive) {
    if (comparePep440(hi, vulnLow) <= 0) return 'no'
  } else {
    if (comparePep440(hi, vulnLow) < 0) return 'no'
  }
  return 'yes'
}
