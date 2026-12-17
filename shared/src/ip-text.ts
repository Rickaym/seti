const IPV4_PART = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/
const HEX_GROUP = /^[0-9a-f]{1,4}$/

/** The 4 bytes of a dotted-decimal IPv4 address, with no leading zeros; null if it is not one. */
export function ipv4Bytes(text: string): number[] | null {
  const parts = text.split('.')
  return parts.length === 4 && parts.every((part) => IPV4_PART.test(part)) ? parts.map(Number) : null
}

/** The 16-bit words one side of `::` spells, a final IPv4 counting as two; null if it cannot. */
function wordsOf(part: string, mayEndInIpv4: boolean): number[] | null {
  if (part === '') {
    return []
  }
  const words: number[] = []
  const pieces = part.split(':')
  for (const [index, piece] of pieces.entries()) {
    const v4 = mayEndInIpv4 && index === pieces.length - 1 ? ipv4Bytes(piece) : null
    if (v4 !== null) {
      const [a = 0, b = 0, c = 0, d = 0] = v4
      words.push(a * 256 + b, c * 256 + d)
    } else if (HEX_GROUP.test(piece)) {
      words.push(Number.parseInt(piece, 16))
    } else {
      return null
    }
  }
  return words
}

/** The 16 bytes of an IPv6 address in any spelling; null if it is not one. */
export function ipv6Bytes(text: string): number[] | null {
  const halves = text.split('::')
  if (halves.length > 2) {
    return null
  }
  const [first = '', second] = halves
  const head = wordsOf(first, second === undefined)
  const tail = second === undefined ? [] : wordsOf(second, true)
  if (head === null || tail === null) {
    return null
  }
  const fill = 8 - head.length - tail.length
  if ((second === undefined && fill !== 0) || (second !== undefined && fill < 1)) {
    return null
  }
  const words = [...head, ...Array.from({ length: fill }, () => 0), ...tail]
  return words.flatMap((word) => [word >> 8, word & 0xff])
}

/** The longest run of two or more zero words, the first of equal runs, as RFC 5952 compresses. */
function zeroRun(words: readonly number[]): { start: number; length: number } {
  let best = { start: -1, length: 0 }
  let start = -1
  for (const [index, word] of [...words, 1].entries()) {
    if (word === 0 && start === -1) {
      start = index
    } else if (word !== 0 && start !== -1) {
      if (index - start > best.length) {
        best = { start, length: index - start }
      }
      start = -1
    }
  }
  return best.length >= 2 ? best : { start: -1, length: 0 }
}

/** An IPv6 address's one spelling: lower-case, no leading zeros, the longest zero run as `::`. */
export function ipv6Text(bytes: readonly number[]): string {
  const words = Array.from({ length: 8 }, (_, i) => (bytes[i * 2] ?? 0) * 256 + (bytes[i * 2 + 1] ?? 0))
  const hex = words.map((word) => word.toString(16))
  const run = zeroRun(words)
  if (run.start === -1) {
    return hex.join(':')
  }
  return `${hex.slice(0, run.start).join(':')}::${hex.slice(run.start + run.length).join(':')}`
}
