/** Two significant figures, so a count or share says its size and nothing finer. */
export const rounded = (n: number) => (n === 0 ? 0 : Number(n.toPrecision(2)))

/** The power of ten nearest a number on one side, its exponent rounded by `round`. */
function power(n: number, round: (x: number) => number): number {
  if (n === 0) {
    return 0
  }
  return 10 ** round(Math.log10(Math.abs(n)))
}

/** The power of ten at or below a number: 3456 reads 1000, -3456 reads -10000. */
export const powerBelow = (n: number) => (n < 0 ? -power(n, Math.ceil) : power(n, Math.floor))

/** The power of ten at or above a number: 3456 reads 10000, -3456 reads -1000. */
export const powerAbove = (n: number) => (n < 0 ? -power(n, Math.floor) : power(n, Math.ceil))

/** The 95th percentile of a list, by nearest rank; 0 for an empty list. */
export function percentile95(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] ?? 0
}
