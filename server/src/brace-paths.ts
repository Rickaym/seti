const GROUP = /\{([^{}]+)\}/
/** Real lines name a few paths in braces; past this much text Seti does not list them. */
const MAX_CHARS = 1024 * 1024

/** Every path a word with `{a,b}` in it names, or null when there are too many to list. */
export function bracePaths(word: string): string[] | null {
  const done: string[] = []
  const waiting = [word]
  let read = 0
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    read += next.length
    if (read > MAX_CHARS) {
      return null
    }
    const group = GROUP.exec(next)
    if (group === null) {
      done.push(next)
    } else {
      const head = next.slice(0, group.index)
      const tail = next.slice(group.index + group[0].length)
      waiting.push(...(group[1] ?? '').split(',').map((choice) => `${head}${choice}${tail}`))
    }
  }
  return done
}
