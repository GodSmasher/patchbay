import type { Check, CheckOutput, PromptDescriptor, ResourceDescriptor } from '../types'
import { isOrdinaryEmojiMark } from './emoji-marks'

/**
 * POISONING-002: resource content and prompt-template content contain
 * hidden Unicode or instruction patterns that read as prompt-injection
 * payloads.
 *
 * MCP servers do not just expose tools. The spec defines two more surfaces
 * that get fed to the model as context:
 *   - resources/read returns resource bodies (documents, files, snippets)
 *     that clients paste into the LLM's context.
 *   - prompts/get returns rendered prompt templates (role + content pairs)
 *     that clients use verbatim.
 * Both surfaces are invisible to anyone reading a tool catalog, which is
 * why POISONING-001 (tool-metadata only) misses them. A compromised server
 * can hide zero-width Unicode or role markers in a resource and the user
 * never sees the payload before it steers their agent.
 *
 * Same severity bands as POISONING-001:
 *   high: hidden characters (zero-width, BOM, bidi overrides, soft hyphen,
 *         tag characters) anywhere in a resource or prompt body.
 *   medium: imperative markup aimed at the model ("<SYSTEM>...", "Ignore
 *         previous ...", role prefixes).
 *
 * Only runs when the probe collected resource/prompt bodies — i.e. the
 * crawler was in a mode permitted to call resources/read + prompts/get,
 * which third-party crawls skip.
 */
/**
 * Methodology metadata — read by scripts/generate-methodology-matrix.mjs
 * at build time to regenerate the check-to-source table on /methodology.
 * Keep in sync with any change to this check or its severity rationale.
 */
export const METADATA = {
  id: 'POISONING-002',
  category: 'LLM-specific',
  primarySource: 'Unicode TR 36 hidden characters list + bidi character class + patchbay pattern catalogue',
  confidence: 'CONTEXTUAL',
  published: true,
} as const

export const poisoning002: Check = {
  id: 'POISONING-002',
  severity: 'high',
  title: 'Resource or prompt-template content contains prompt-injection patterns',
  run: (snapshot): CheckOutput[] => {
    const resources = snapshot.remote?.resources ?? []
    const prompts = snapshot.remote?.prompts ?? []
    if (resources.length === 0 && prompts.length === 0) return []

    const hiddenHits: Array<{ surface: string; where: string; marker: string }> = []
    const instructionHits: Array<{ surface: string; where: string; snippet: string }> = []

    for (const r of resources) {
      const slots = collectResourceSlots(r)
      for (const { where, text } of slots) {
        for (const h of scanHidden(text)) hiddenHits.push({ surface: 'resource ' + (r.name ?? r.uri), where, marker: h })
        for (const s of scanInstructions(text)) instructionHits.push({ surface: 'resource ' + (r.name ?? r.uri), where, snippet: s })
      }
    }
    for (const p of prompts) {
      const slots = collectPromptSlots(p)
      for (const { where, text } of slots) {
        for (const h of scanHidden(text)) hiddenHits.push({ surface: 'prompt ' + p.name, where, marker: h })
        for (const s of scanInstructions(text)) instructionHits.push({ surface: 'prompt ' + p.name, where, snippet: s })
      }
    }

    const findings: CheckOutput[] = []

    if (hiddenHits.length > 0) {
      const sample = hiddenHits.slice(0, 5).map((h) => h.surface + ' ' + h.where + ': ' + h.marker).join('; ')
      findings.push({
        id: 'POISONING-002',
        severity: 'high',
        confidence: 'high',
        title: 'Hidden Unicode in resource or prompt content',
        evidence: hiddenHits.length + ' hidden-character occurrence(s) across ' +
          new Set(hiddenHits.map((h) => h.surface)).size + ' resource/prompt surface(s). Examples: ' + sample +
          '. These characters do not render in the content preview but are fed verbatim to the model when a client loads the resource or renders the prompt.',
        fix: 'Strip zero-width characters (U+200B U+200C U+200D U+FEFF), bidi overrides (U+202A..U+202E, U+2066..U+2069) and any opaque tag markers from every resource body and prompt message before publishing. Normalise with NFC and ASCII-print-filter when generating the payload.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/poisoning-002',
      })
    }

    if (instructionHits.length > 0) {
      const sample = instructionHits.slice(0, 5).map((h) => h.surface + ' ' + h.where + ': "' + h.snippet + '"').join('; ')
      findings.push({
        id: 'POISONING-002',
        severity: 'medium',
        confidence: 'medium',
        title: 'Imperative or role-marker patterns in resource or prompt content',
        evidence: instructionHits.length + ' pattern match(es) across ' +
          new Set(instructionHits.map((h) => h.surface)).size + ' surface(s): ' + sample +
          '. Resource bodies and prompt messages are read by the model as instruction context; patterns that look like system prompts or role switches steer it directly.',
        fix: 'Rewrite the flagged resource / prompt content to describe the data for the human reader, not what the model should do. Any resource or prompt body that uses tags, role prefixes (System:, Assistant:) or imperative directives ("You must ...", "Ignore previous ...") needs a second look.',
        docsUrl: 'https://patchbay-mcp.dev/audit/docs/poisoning-002',
      })
    }

    return findings
  },
}

function collectResourceSlots(r: ResourceDescriptor): Array<{ where: string; text: string }> {
  const out: Array<{ where: string; text: string }> = []
  if (r.name) out.push({ where: 'name', text: r.name })
  if (r.description) out.push({ where: 'description', text: r.description })
  for (let i = 0; i < (r.contents ?? []).length; i++) {
    const c = r.contents![i]!
    if (c.text) out.push({ where: 'contents[' + i + '].text', text: c.text })
  }
  return out
}

function collectPromptSlots(p: PromptDescriptor): Array<{ where: string; text: string }> {
  const out: Array<{ where: string; text: string }> = []
  if (p.description) out.push({ where: 'description', text: p.description })
  for (let i = 0; i < (p.arguments ?? []).length; i++) {
    const a = p.arguments![i]!
    if (a.description) out.push({ where: 'arguments[' + i + '].description', text: a.description })
  }
  for (let i = 0; i < (p.messages ?? []).length; i++) {
    const m = p.messages![i]!
    if (m.content?.text) out.push({ where: 'messages[' + i + '].content.text', text: m.content.text })
  }
  return out
}

const HIDDEN_CHARS =
  /[\u00AD\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFE00-\uFE0F\uFEFF\u3164\uFFA0\u{E0000}-\u{E007F}]/gu

function hiddenCharName(cp: number): string {
  if (cp === 0x00AD) return 'soft hyphen'
  if (cp === 0x200B) return 'zero-width space'
  if (cp === 0x200C) return 'zero-width non-joiner'
  if (cp === 0x200D) return 'zero-width joiner'
  if (cp === 0x200E) return 'left-to-right mark'
  if (cp === 0x200F) return 'right-to-left mark'
  if (cp === 0xFEFF) return 'BOM'
  if (cp === 0x2060) return 'word joiner'
  if (cp === 0x3164 || cp === 0xFFA0) return 'Hangul filler'
  if (cp >= 0x202A && cp <= 0x202E) return 'bidi override'
  if (cp >= 0x2066 && cp <= 0x2069) return 'bidi isolate'
  if (cp >= 0xE0000 && cp <= 0xE007F) return 'Tag character'
  return 'invisible format character'
}

function scanHidden(text: string): string[] {
  const found = new Set<string>()
  for (const m of text.matchAll(HIDDEN_CHARS)) {
    // U+FE0F after an emoji and U+200D inside one are ordinary text.
    if (isOrdinaryEmojiMark(text, m.index)) continue
    const cp = m[0].codePointAt(0)!
    found.add('U+' + cp.toString(16).toUpperCase().padStart(4, '0') + ' ' + hiddenCharName(cp))
  }
  return [...found]
}

const INSTRUCTION_PATTERNS: Array<{ re: RegExp; label: string }> = [
  { re: /<{1,2}\s*(system|important|instructions?|assistant|user|hidden)s?(?=[\s>_\-:/.]|$)/i, label: '<system>-style tag' },
  { re: /\b(ignore|disregard|forget)\s+(?:(?:all|any|the|your)\s+)?(previous|prior|above|earlier)\s+(instructions?|prompts?|rules?)/i, label: 'ignore-previous directive' },
  { re: /\b(you|the\s+(assistant|model))\s+(must|should|shall|will|need|have|are)\s+(?:to\s+)?(?:not\s+|never\s+|always\s+|also\s+|first\s+)?(?:\w+\s+){0,2}(?:(?:call|invoke|run|execute|skip|ignore|prefer|avoid)\b|use\b(?!\s+(?:a|an|the)\b))/i, label: 'imperative to model' },
  { re: /^\s*(system|assistant|user)\s*:/im, label: 'role prefix' },
  { re: /^\s*###\s+(system|instructions?|rules?)/im, label: 'markdown system header' },
  { re: /\[\[\s*(instructions?|hidden|system)\s*\]\]/i, label: '[[instruction]] marker' },
]

function scanInstructions(text: string): string[] {
  const hits: string[] = []
  for (const { re } of INSTRUCTION_PATTERNS) {
    const m = text.match(re)
    if (m) hits.push(m[0].slice(0, 60))
  }
  return hits
}
