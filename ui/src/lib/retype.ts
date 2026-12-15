/** How long one erased character takes, before the cap speeds a long change up. */
const ERASE_MS = { min: 12, max: 18 }

/** How long one typed character takes, before the cap speeds a long change up. */
const TYPE_MS = { min: 22, max: 32 }

/** Most a whole change takes, however long the texts are. */
export const RETYPE_MAX_MS = 900

/** Most lines retyping at once on a page; a change past that shows its new text at once. */
const RETYPE_MAX_LINES = 4

/** One text a retyped line shows, and when it shows, in milliseconds from the start. */
export interface RetypeStep {
  text: string
  at: number
}

const chars = (text: string) => Array.from(text)

/** How many characters two texts share from their start. */
function sharedLength(a: readonly string[], b: readonly string[]): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) {
    n += 1
  }
  return n
}

/** The texts shown going from `from` to `to`: erased back to their shared start, then typed. */
export function retypeTexts(from: string, to: string): string[] {
  const was = chars(from)
  const next = chars(to)
  const keep = sharedLength(was, next)
  const erased = was.slice(keep).map((_, n) => was.slice(0, was.length - n - 1).join(''))
  const typed = next.slice(keep).map((_, n) => next.slice(0, keep + n + 1).join(''))
  return [...erased, ...typed]
}

const within = ({ min, max }: { min: number; max: number }, random: () => number) => min + (max - min) * random()

/** The steps from `from` to `to` with their times: erasing beats typing, all within the cap. */
export function retypePlan(from: string, to: string, random: () => number = Math.random): RetypeStep[] {
  const texts = retypeTexts(from, to)
  const erasing = chars(from).length - sharedLength(chars(from), chars(to))
  const delays = texts.map((_, n) => within(n < erasing ? ERASE_MS : TYPE_MS, random))
  const total = delays.reduce((sum, delay) => sum + delay, 0)
  const scale = total > RETYPE_MAX_MS ? RETYPE_MAX_MS / total : 1
  let at = 0
  return texts.map((text, n) => {
    at += (delays[n] ?? 0) * scale
    return { text, at: Math.round(at) }
  })
}

/** The text a plan shows `elapsed` milliseconds in, or null before its first step. */
export function textAt(plan: readonly RetypeStep[], elapsed: number): string | null {
  return plan.findLast((step) => step.at <= elapsed)?.text ?? null
}

/** Slots for lines retyping at once: a line that gets none shows its new text without motion. */
export function createRetypeSlots(max: number) {
  let taken = 0
  return {
    take(): boolean {
      if (taken >= max) {
        return false
      }
      taken += 1
      return true
    },
    give(): void {
      taken = Math.max(0, taken - 1)
    },
  }
}

/** The slots every retyping line on the page shares. */
export const retypeSlots = createRetypeSlots(RETYPE_MAX_LINES)
