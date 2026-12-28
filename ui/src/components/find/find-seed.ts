import { useSyncExternalStore } from 'react'

/** A seed older than this is dropped, so a chat opened much later does not open find by surprise. */
const SEED_TTL_MS = 15_000

/** What a chat's find opens with when it shows: the words, and the message to land on. */
export interface FindSeed {
  query: string
  messageId: number
  /** Whether find starts with tool calls included, for a seed that points at one. */
  tools: boolean
  /** Changes with every seed, so a chat applies each one once. */
  serial: number
  at: number
}

const seeds = new Map<string, FindSeed>()
const listeners = new Set<() => void>()
let serial = 0

const emit = () => {
  for (const listener of listeners) {
    listener()
  }
}

/** Opens find in the chat searched at `path` with `query` on `messageId`, now or once it shows. */
export function seedFind(path: string, query: string, messageId: number, tools = false): void {
  serial += 1
  seeds.set(path, { query, messageId, tools, serial, at: Date.now() })
  emit()
}

/** Forgets a seed the chat applied. */
export function clearFindSeed(path: string, applied: number): void {
  if (seeds.get(path)?.serial === applied) {
    seeds.delete(path)
    emit()
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const fresh = (seed: FindSeed | undefined) => (seed !== undefined && Date.now() - seed.at < SEED_TTL_MS ? seed : null)

/** The seed waiting for the chat at `path`, if any. */
export const useFindSeed = (path: string): FindSeed | null =>
  useSyncExternalStore(subscribe, () => fresh(seeds.get(path)))
