/** The circles a stack shows: up to three initials, the last one `+N` when more people are on it. */
export function stackOf(initials: readonly string[], people: number): string[] {
  if (people <= 1) {
    return []
  }
  const shown = initials.slice(0, people > 3 ? 2 : 3)
  const more = people - shown.length
  return more > 0 ? [...shown, `+${String(more)}`] : shown
}

/** Who is on it, as the tile's tooltip says it: initials only, since names never reach the page. */
export function peopleLine(initials: readonly string[], people: number): string {
  const listed = initials.join(', ')
  if (listed === '') {
    return `${String(people)} people`
  }
  const more = people - initials.length
  return more > 0
    ? `${String(people)} people: ${listed} and ${String(more)} more`
    : `${String(people)} people: ${listed}`
}
