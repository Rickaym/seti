import { isRecord } from '@seti/shared'

/** A request Seti's Docker access does not allow, with words the agent reads as Docker's error. */
export class DockerRefusal extends Error {
  readonly status: number

  constructor(message: string, status = 403) {
    super(message)
    this.name = 'DockerRefusal'
    this.status = status
  }
}

export const refuse = (what: string): never => {
  throw new DockerRefusal(`Seti's Docker access does not allow ${what}`)
}

/** A field holds something: not absent, null, false, zero, an empty string, list or object. */
export function isSet(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === 0 || value === '') {
    return false
  }
  if (Array.isArray(value)) {
    return value.length > 0
  }
  return !isRecord(value) || Object.keys(value).length > 0
}

/** Refuses every key that holds something and is not in `known`: new fields stay off. */
export function refuseUnknown(record: Record<string, unknown>, known: ReadonlySet<string>, where: string): void {
  for (const [key, value] of Object.entries(record)) {
    if (!known.has(key) && isSet(value)) {
      refuse(`${where}.${key}, which it does not know`)
    }
  }
}

export const recordOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {})

export const stringsOf = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

/** A string or number field as text; anything else as empty. */
export function textOf(value: unknown): string {
  if (typeof value === 'number') {
    return String(value)
  }
  return typeof value === 'string' ? value : ''
}
