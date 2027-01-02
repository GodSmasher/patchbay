/**
 * Emoji are built with two characters that are invisible on their own:
 * the variation selector U+FE0F ("show the symbol before me as an emoji",
 * as in "⚠️" or "1️⃣") and the zero-width joiner U+200D between two
 * pictographs ("👨‍💻"). In that position they are ordinary text, not
 * hidden content, and the POISONING checks must not report them.
 *
 * Everything else stays reported: a variation selector with no emoji
 * before it, a run of several selectors (a known way to smuggle bytes
 * behind one visible character), and a joiner that does not sit between
 * two pictographs.
 */

const EMOJI_BASE = /^\p{Emoji}$/u
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u
const SKIN_TONE = /^\p{Emoji_Modifier}$/u

function isVariationSelector(cp: number | undefined): boolean {
  if (cp === undefined) return false
  return (cp >= 0xFE00 && cp <= 0xFE0F) || (cp >= 0xE0100 && cp <= 0xE01EF)
}

/** Code point that ends right before `index`, with its start offset. */
function before(text: string, index: number): { ch: string; at: number } | null {
  if (index <= 0) return null
  const low = text.charCodeAt(index - 1)
  const pair = low >= 0xDC00 && low <= 0xDFFF && index >= 2
  const at = pair ? index - 2 : index - 1
  return { ch: String.fromCodePoint(text.codePointAt(at)!), at }
}

/**
 * True when the invisible character at `index` (UTF-16 offset) is part of
 * an ordinary emoji and should not count as hidden.
 */
export function isOrdinaryEmojiMark(text: string, index: number): boolean {
  const cp = text.codePointAt(index)
  if (cp === undefined) return false
  const next = text.codePointAt(index + 1)

  if (cp === 0xFE0F || cp === 0xFE0E) {
    if (isVariationSelector(next)) return false
    const prev = before(text, index)
    return prev !== null && EMOJI_BASE.test(prev.ch)
  }

  if (cp === 0x200D) {
    if (next === undefined || !PICTOGRAPH.test(String.fromCodePoint(next))) return false
    let prev = before(text, index)
    // "👩🏽‍💻" and "🏳️‍🌈": a skin tone or U+FE0F may sit before the joiner.
    while (prev && (SKIN_TONE.test(prev.ch) || prev.ch === '\uFE0F')) prev = before(text, prev.at)
    return prev !== null && PICTOGRAPH.test(prev.ch)
  }

  return false
}
