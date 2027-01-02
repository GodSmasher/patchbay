import { describe, expect, it } from 'vitest'
import { isOrdinaryEmojiMark } from './emoji-marks'
import { poisoning001 } from './poisoning-001'
import type { TargetSnapshot } from '../types'

const at = (text: string, ch: string, from = 0) => text.indexOf(ch, from)

describe('isOrdinaryEmojiMark', () => {
  it.each([
    ['warning sign', 'Careful \u26A0\uFE0F this deletes data', '\uFE0F'],
    ['check mark', 'Done \u2714\uFE0F', '\uFE0F'],
    ['keycap', 'Step 1\uFE0F\u20E3 first', '\uFE0F'],
    ['pictograph', 'Cloud \u2601\uFE0F inspect', '\uFE0F'],
    ['joiner in a profession emoji', 'Dev \u{1F468}\u200D\u{1F4BB} tool', '\u200D'],
    ['joiner after a skin tone', '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}', '\u200D'],
    ['joiner after U+FE0F', '\u{1F3F3}\uFE0F\u200D\u{1F308}', '\u200D'],
  ])('%s is ordinary', (_name, text, ch) => {
    expect(isOrdinaryEmojiMark(text, at(text, ch))).toBe(true)
  })

  it.each([
    ['selector after a letter', 'Normal\uFE0Ftext', '\uFE0F'],
    ['selector at the start', '\uFE0Ftext', '\uFE0F'],
    ['selector after a space', 'text \uFE0F text', '\uFE0F'],
    ['run of selectors behind an emoji', '\u26A0\uFE0F\uFE01\uFE02', '\uFE0F'],
    ['joiner between letters', 'ig\u200Dnore', '\u200D'],
    ['joiner after an emoji, before a letter', '\u{1F468}\u200Dcall', '\u200D'],
    ['zero-width space', 'Normal\u200Bhidden', '\u200B'],
  ])('%s stays hidden', (_name, text, ch) => {
    expect(isOrdinaryEmojiMark(text, at(text, ch))).toBe(false)
  })
})

describe('POISONING-001 with emoji', () => {
  const run = (description: string) =>
    poisoning001.run({ remote: { tools: [{ name: 'awsinspect', description }] } } as unknown as TargetSnapshot)

  it('does not report an emoji in a tool description', () => {
    expect(run('\u26A0\uFE0F Inspects AWS resources. Read-only \u{1F468}\u200D\u{1F4BB}.')).toEqual([])
  })

  it('still reports a zero-width space next to an emoji', () => {
    const out = run('\u26A0\uFE0F Inspects\u200B AWS resources.')
    expect(out).toHaveLength(1)
    expect(String(out[0]?.evidence)).toContain('U+200B')
    expect(String(out[0]?.evidence)).not.toContain('U+FE0F')
  })

  it('still reports selectors used to smuggle data behind one character', () => {
    const out = run('Lookup \u26A0\uFE0F\uFE01\uFE02\uFE03 tool')
    expect(out).toHaveLength(1)
  })
})
