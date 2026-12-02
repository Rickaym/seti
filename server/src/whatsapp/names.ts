import { oneLineName } from '../policy/plain-message.js'

/** Letters from other scripts that read as Latin ones, and pairs that read as one letter. */
const CONFUSABLES: readonly [RegExp, string][] = [
  [/[\u0430\u03B1]/g, 'a'],
  [/[\u0435\u03B5]/g, 'e'],
  [/[\u043E\u03BF0]/g, 'o'],
  [/[\u0440\u03C1]/g, 'p'],
  [/\u0441/g, 'c'],
  [/[\u0443\u03C5]/g, 'y'],
  [/[\u0445\u03C7]/g, 'x'],
  [/[\u0456\u03B9i1|]/g, 'l'],
  [/\u0458/g, 'j'],
  [/\u0455/g, 's'],
  [/\u03BA/g, 'k'],
  [/\u03BD/g, 'v'],
  [/\u03C4/g, 't'],
  [/rn/g, 'm'],
  [/vv/g, 'w'],
]

/** A name folded to how it reads, so two names a person cannot tell apart share one key. */
export function nameKey(name: string): string {
  const plain = oneLineName(name, 200).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  return CONFUSABLES.reduce((text, [from, to]) => text.replace(from, to), plain).replace(/[^\p{L}\p{N}]/gu, '')
}

/**
 * A name worth keeping for a chat: one clean line, never the chat's own number or the bridge's
 * stand-in for a name it does not know ("Group 1203..."), which name nothing.
 */
export function chatName(raw: unknown, jid: string): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const name = oneLineName(raw, 80)
  const user = jid.split('@')[0] ?? ''
  const digits = name.replace(/[\s+()-]/g, '')
  const standIn = name === '' || digits === user || name === `Group ${user}` || /^\+?\d+$/.test(digits)
  return standIn || name.includes('@') || nameKey(name) === '' ? null : name
}
