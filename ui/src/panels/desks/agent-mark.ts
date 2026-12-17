/** Letters that read as the letters of "seti" once case and width are folded away. */
const LOOK_ALIKE: ReadonlyMap<string, string> = new Map([
  ['\u0455', 's'],
  ['\u0435', 'e'],
  ['\u0456', 'i'],
  ['\u0131', 'i'],
  ['\u0442', 't'],
  ['\u03b5', 'e'],
  ['\u03b9', 'i'],
  ['\u03c4', 't'],
  ['5', 's'],
  ['$', 's'],
  ['3', 'e'],
  ['7', 't'],
  ['1', 'i'],
  ['l', 'i'],
  ['!', 'i'],
  ['|', 'i'],
])

/** Whether a name an agent chose starts like "Seti", whatever its case, width or look-alikes. */
export function startsLikeSeti(text: string): boolean {
  const folded = Array.from(text.normalize('NFKC').toLowerCase(), (char) => LOOK_ALIKE.get(char) ?? char).join('')
  return folded.replace(/^[^a-z0-9]+/, '').startsWith('seti')
}

/** A name an agent chose as a desk shows it: quoted when it starts like Seti, else as written. */
export const agentWords = (text: string): string => (startsLikeSeti(text) ? `\u201c${text}\u201d` : text)
