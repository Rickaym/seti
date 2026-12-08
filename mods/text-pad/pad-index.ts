import { NAME_MAX } from './pad-text.js'

/** One pad as its tab shows it; its text is stored apart, under its id. */
export interface PadTab {
  id: string
  name: string
}

/** The id and name the single pad of earlier versions takes as the first tab. */
export const FIRST_PAD: PadTab = { id: 'pad', name: 'Pad' }

const isTab = (value: unknown): value is PadTab =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { id?: unknown }).id === 'string' &&
  typeof (value as { name?: unknown }).name === 'string'

/** The pads a stored value lists, or null when it lists none. */
export function padsOf(value: unknown): PadTab[] | null {
  if (!Array.isArray(value)) {
    return null
  }
  const pads = value.filter(isTab).map(({ id, name }) => ({ id, name }))
  return pads.length === 0 ? null : pads
}

const key = (name: string) => name.trim().toLocaleLowerCase('en')

/** The pad called `name`, ignoring case and the spaces around it. */
export const padNamed = (pads: readonly PadTab[], name: string) => pads.find((pad) => key(pad.name) === key(name))

/** The first free name of the form "Pad 2" for a new pad. */
export function nextName(pads: readonly PadTab[]): string {
  for (let n = pads.length + 1; ; n += 1) {
    const name = `Pad ${String(n)}`
    if (padNamed(pads, name) === undefined) {
      return name
    }
  }
}

/** Why a name cannot be a pad's, or null when it can; `self` is the pad being renamed. */
export function nameProblem(pads: readonly PadTab[], name: string, self?: string): string | null {
  if (name.trim() === '') {
    return 'Give the pad a name'
  }
  if (name.trim().length > NAME_MAX) {
    return `A pad's name has at most ${String(NAME_MAX)} characters`
  }
  const taken = padNamed(pads, name)
  return taken !== undefined && taken.id !== self ? `A pad is already called ${taken.name}` : null
}

/** The pads with `id` moved to position `at`, clamped to the ends. */
export function movedTo(pads: readonly PadTab[], id: string, at: number): PadTab[] {
  const pad = pads.find((one) => one.id === id)
  if (pad === undefined) {
    return [...pads]
  }
  const rest = pads.filter((one) => one.id !== id)
  const place = Math.max(0, Math.min(Math.trunc(at), rest.length))
  return [...rest.slice(0, place), pad, ...rest.slice(place)]
}

/** The pad names as a sentence, such as "Pad, Work and Ideas". */
export function namesText(pads: readonly PadTab[]): string {
  const names = pads.map((pad) => pad.name)
  const last = names.pop()
  return names.length === 0 ? (last ?? '') : `${names.join(', ')} and ${String(last)}`
}
