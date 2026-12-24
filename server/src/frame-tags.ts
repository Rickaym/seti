import { HANDOVER_TAG, SECOND_OPINION_TAG } from '@seti/shared'

/** The tags updates reach an agent in; a body may neither open nor close any of them. */
const FRAME_TAGS = [
  'desk-submission',
  'desk-brief',
  'update',
  'team-chat',
  'workspace-edit',
  'channel-event',
  'thread-reply',
  'agent-turn',
  'seti-answer',
  SECOND_OPINION_TAG,
  HANDOVER_TAG,
  'user-words',
  'agent-text',
  'user-text',
  'user-later',
]

/** An attribute value that cannot end its quotes or start a tag. */
export const tagAttribute = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** A tag's attributes, escaped, each with a leading space; undefined ones are left out. */
export const attributesOf = (attributes: Record<string, string | undefined>) =>
  Object.entries(attributes)
    .flatMap(([name, value]) => (value === undefined ? [] : [` ${name}="${tagAttribute(value)}"`]))
    .join('')

/** `<` and the characters that look like it, any of which could start a tag. */
const LESS = /[<\u02C2\u1438\u2039\u2329\u276C\u276E\u27E8\u29FC\u3008\uFE64\uFF1C]/gu

/** What can hide inside a tag name: default-ignorable characters and combining marks. */
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{M}]/gu

/** Letters of other scripts that look like those in tag names, and dash and slash look-alikes. */
const LOOK_ALIKES = new Map(
  Object.entries({
    a: '\u0430\u03B1\u0251\u1D00',
    b: '\u0432\u044C\u0299',
    c: '\u0441\u03F2\u1D04',
    d: '\u0501\u1D05',
    e: '\u0435\u03B5\u1D07',
    g: '\u0261\u0262',
    h: '\u04BB\u043D\u029C\u0570',
    i: '\u0456\u03B9\u0131\u026A',
    j: '\u0458\u0237',
    k: '\u043A\u03BA\u1D0B',
    l: '\u04CF\u029F',
    m: '\u043C\u1D0D',
    n: '\u043F\u03B7\u0274\u0578',
    o: '\u043E\u03BF\u0585\u1D0F',
    p: '\u0440\u03C1\u1D18',
    r: '\u0280\u0433',
    s: '\u0455\uA731',
    t: '\u0442\u03C4\u1D1B',
    u: '\u03C5\u057D\u1D1C',
    v: '\u03BD\u1D20',
    w: '\u051D\u0448\u03C9\u1D21',
    x: '\u0445\u03C7',
    y: '\u0443\u03B3\u028F',
    z: '\u1D22',
    '-': '\u02D7\u2010\u2011\u2012\u2013\u2014\u2015\u2043\u2212\u2796\u2E3A\u2E3B\u30FC\uFE58',
    '/': '\u2044\u2215\u2571\u29F8\u3033',
  }).flatMap(([plain, alikes]) => Array.from(alikes, (alike) => [alike, plain] as const)),
)

/** A character as tag detection reads it: NFKC, lower case, hidden parts out, look-alikes plain. */
const plain = (char: string) =>
  char
    .normalize('NFKC')
    .toLowerCase()
    .replace(HIDDEN, '')
    .replace(/[\u0080-\u{10FFFF}]/gu, (other) => LOOK_ALIKES.get(other) ?? other)

const NAME_CHARS = /^[a-z\s/-]*$/

/** Tag names as one pattern that allows spaces between their letters, after any spaces or slashes. */
function namesPattern(tags: readonly string[]): RegExp {
  const names = tags.map((tag) =>
    tag
      .replace(/[^a-z-]/g, '')
      .replace(/[a-z-]/g, (char, at: number) => [at === 0 ? '' : '\\s*', char === '-' ? '[\\s-]*' : char].join('')),
  )
  return new RegExp(`^[\\s/]*(?:${names.join('|')})(?![a-z-])`)
}

interface Names {
  pattern: RegExp
  longest: number
}

const namesOf = (tags: readonly string[]): Names => ({
  pattern: namesPattern(tags),
  longest: Math.max(...tags.map((tag) => tag.length)),
})

/**
 * Whether what follows a `<` at `from` reads as one of the tag names. The read stops at the
 * first character no name has, such as the next `<`, so reads never overlap and stay linear.
 */
function tagFollows(text: string, from: number, names: Names): boolean {
  let shape = ''
  let letters = 0
  for (let at = from; at < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(at) ?? 0)
    at += char.length
    const part = plain(char)
    shape += part
    letters += part.replace(/[\s/]/g, '').length
    if (!NAME_CHARS.test(part) || letters > names.longest) {
      break
    }
  }
  return names.pattern.test(shape)
}

function contained(text: string, names: Names): string {
  return text.replace(LESS, (less: string, at: number) => (tagFollows(text, at + less.length, names) ? '&lt;' : less))
}

/**
 * Text in which every opening or closing of the named tags reads as plain text: in any case,
 * spacing or width, with letters, dashes or slashes from other scripts, and with hidden
 * characters or marks inside the name. Only the `<` changes, to `&lt;`.
 */
export const containTags = (text: string, tags: readonly string[]): string => contained(text, namesOf(tags))

const FRAMES = namesOf(FRAME_TAGS)

/** Text that can neither open nor close any frame. */
export const containFrames = (text: string): string => contained(text, FRAMES)
