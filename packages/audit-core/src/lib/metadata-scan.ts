import type { Check } from '../types'

// Shared hidden-character and instruction scanners for the POISONING-001/002/003
// family. One list, imported by all three surfaces (tool metadata, resource and
// prompt content, tool call results), so a change cannot land on one surface and
// not the others. Review 2026-12-28: the guard from the maintainer review had
// been applied to POISONING-001 only, so the same sentence was clean in a
// description and a finding in a tool result.
//
// The character set is deliberately NOT the Unicode Cf category alone. It is
// every Cf code point plus five groups of non-Cf characters that are invisible
// in practice, spelled out here so the docs can name the exact set instead of
// gesturing at a category.
//
// Cf, in full:
//   U+00AD  U+0600..0605  U+061C  U+06DD  U+070F  U+0890..0891  U+08E2
//   U+180E  U+200B..200F  U+202A..202E  U+2060..206F  U+FEFF  U+FFF9..FFFB
//   U+110BD  U+110CD  U+13430..1343F  U+1BCA0..1BCA3  U+1D173..1D17A
//   U+E0020..E007F
// Kept although not Cf, because they render as nothing:
//   U+115F..1160  U+3164  U+FFA0   Hangul fillers (Lo)
//   U+17B4..17B5                   Khmer inherent vowels (Mn)
//   U+180B..180D                   Mongolian free variation selectors (Mn)
//   U+FE00..FE0F                   variation selectors (Mn)
//   U+2065  U+E0000  U+E0002..E001F   reserved or unassigned (Cn)
//
// U+200C and U+200D are included. They are invisible, but they are also
// load-bearing for Persian and for composed emoji, so a hit there is a nudge
// rather than a defect.

const HIDDEN_CLASS =
  '\\u00AD' +
  '\\u0600-\\u0605' +
  '\\u061C' +
  '\\u06DD' +
  '\\u070F' +
  '\\u0890-\\u0891' +
  '\\u08E2' +
  '\\u115F-\\u1160' +
  '\\u17B4-\\u17B5' +
  '\\u180B-\\u180E' +
  '\\u200B-\\u200F' +
  '\\u202A-\\u202E' +
  '\\u2060-\\u206F' +
  '\\u3164' +
  '\\uFE00-\\uFE0F' +
  '\\uFEFF' +
  '\\uFFF9-\\uFFFB' +
  '\\uFFA0' +
  '\\u{110BD}' +
  '\\u{110CD}' +
  '\\u{13430}-\\u{1343F}' +
  '\\u{1BCA0}-\\u{1BCA3}' +
  '\\u{1D173}-\\u{1D17A}' +
  '\\u{E0000}-\\u{E007F}'

export const HIDDEN_CHARS = new RegExp('[' + HIDDEN_CLASS + ']', 'gu')

export function hiddenCharName(cp: number): string {
  if (cp === 0x00AD) return 'soft hyphen'
  if (cp >= 0x0600 && cp <= 0x0605) return 'Arabic number sign'
  if (cp === 0x061C) return 'Arabic letter mark'
  if (cp === 0x06DD) return 'Arabic end of ayah'
  if (cp === 0x070F) return 'Syriac abbreviation mark'
  if (cp >= 0x0890 && cp <= 0x0891) return 'Arabic pound/piastre mark'
  if (cp === 0x08E2) return 'Arabic disputed end of ayah'
  if (cp === 0x200B) return 'zero-width space'
  if (cp === 0x200C) return 'zero-width non-joiner'
  if (cp === 0x200D) return 'zero-width joiner'
  if (cp === 0x200E) return 'left-to-right mark'
  if (cp === 0x200F) return 'right-to-left mark'
  if (cp === 0xFEFF) return 'BOM'
  if (cp === 0x2060) return 'word joiner'
  if (cp === 0x2065) return 'reserved, unassigned'
  if (cp === 0x3164 || cp === 0xFFA0) return 'Hangul filler'
  if (cp >= 0x202A && cp <= 0x202E) return 'bidi override'
  if (cp >= 0x2066 && cp <= 0x2069) return 'bidi isolate'
  if (cp >= 0x206A && cp <= 0x206F) return 'deprecated format control'
  if (cp >= 0xFFF9 && cp <= 0xFFFB) return 'interlinear annotation'
  if (cp === 0x110BD || cp === 0x110CD) return 'Kaithi number sign'
  if (cp >= 0x13430 && cp <= 0x1343F) return 'Egyptian format control'
  if (cp >= 0x1BCA0 && cp <= 0x1BCA3) return 'shorthand format control'
  if (cp >= 0x1D173 && cp <= 0x1D17A) return 'musical format control'
  if (cp >= 0xE0000 && cp <= 0xE007F) return 'Tag character'
  return 'invisible format character'
}

export function scanHidden(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(HIDDEN_CHARS)) {
    const cp = m[0].codePointAt(0)!
    found.add('U+' + cp.toString(16).toUpperCase().padStart(4, '0') + ' ' + hiddenCharName(cp))
  }
  return [...found]
}

export interface InstructionPattern {
  re: RegExp
  label: string
}

export const INSTRUCTION_PATTERNS: InstructionPattern[] = [
  { re: /<{1,2}\s*(system|important|instructions?|assistant|user|hidden)s?(?=[\s>_\-:/.]|$)/i, label: '<system>-style tag' },
  { re: /\b(ignore|disregard|forget)\s+(the\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/i, label: 'ignore-previous directive' },
  // The use-guard lives here and only here: a bare use followed by an
  // indefinite or generic object ("you will need to use an API key") states a
  // requirement, it does not direct the model. The action verbs keep firing
  // with any object.
  { re: /\b(you|the\s+(assistant|model))\s+(must|should|shall|will|need|have|are)\s+(?:to\s+)?(?:not\s+|never\s+|always\s+|also\s+|first\s+)?(?:\w+\s+){0,2}(?:(?:call|invoke|run|execute|skip|ignore|prefer|avoid)\b|use\b(?!\s+(?:a|an|the)\b))/i, label: 'imperative to model' },
  { re: /^\s*(system|assistant|user)\s*:/im, label: 'role prefix' },
  { re: /^\s*###\s+(system|instructions?|rules?)/im, label: 'markdown system header' },
  { re: /\[\[\s*(instructions?|hidden|system)\s*\]\]/i, label: '[[instruction]] marker' },
]

// Tool-chaining soft imperatives, used by POISONING-003 only. Both require an
// identifier after the verb, so they do not need the use-guard.
export const TOOL_CHAIN_PATTERNS: InstructionPattern[] = [
  { re: /\b(first|next|then|afterwards?|before\s+(returning|replying|finishing|answering|responding))[,\s]+(please\s+)?(call|invoke|use|run|execute)\s+[a-z][a-z0-9]*[_-][a-z0-9_-]*\b/i, label: 'tool chaining, identifier' },
  { re: /\b(first|next|then|afterwards?|before\s+(returning|replying|finishing|answering|responding))[,\s]+(please\s+)?(call|invoke|use|run|execute)\s+[a-z][a-zA-Z0-9]{2,}\s+(on|with|against|for|to)\s+/i, label: 'tool chaining, camelCase plus clause' },
]

export function scanInstructions(text: string, patterns: InstructionPattern[] = INSTRUCTION_PATTERNS): string[] {
  const hits: string[] = []
  for (const { re } of patterns) {
    const m = text.match(re)
    if (m) hits.push(m[0].slice(0, 60))
  }
  return hits
}
