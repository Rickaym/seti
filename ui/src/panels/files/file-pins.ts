import type { FilePin, FilePins } from '@seti/shared'
import { useEffect, useSyncExternalStore } from 'react'
import { apiDelete, apiGet, apiPost, errorText } from '@/api'
import { toast } from '@/lib/toast'

/** Each agent's pinned files as last loaded, shared by its Files panel, viewer and palette. */
const loaded = new Map<string, FilePins>()
const listeners = new Set<() => void>()
/** Loads in flight per agent, and agents whose list changed again while one was in flight. */
const inFlight = new Map<string, Promise<void>>()
const again = new Set<string>()

const pinsPath = (taskId: string) => `/tasks/${taskId}/file-pins`

function publish(taskId: string, pins: FilePins): void {
  loaded.set(taskId, pins)
  for (const listener of listeners) {
    listener()
  }
}

/** Reloads the agent's pins, once more after a load in flight when asked again meanwhile. */
export async function reloadPins(taskId: string): Promise<void> {
  const running = inFlight.get(taskId)
  if (running !== undefined) {
    again.add(taskId)
    return running
  }
  const load = apiGet<FilePins>(pinsPath(taskId))
    .then(
      (pins) => {
        publish(taskId, pins)
      },
      () => undefined,
    )
    .finally(() => {
      inFlight.delete(taskId)
      if (again.delete(taskId)) {
        void reloadPins(taskId)
      }
    })
  inFlight.set(taskId, load)
  return load
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The agent's pinned files as last loaded, or null before the first load. */
export const useFilePins = (taskId: string): FilePins | null =>
  useSyncExternalStore(subscribe, () => loaded.get(taskId) ?? null)

/** The agent's pinned files, loaded again whenever the caller mounts. */
export function useLoadedFilePins(taskId: string): FilePins | null {
  const pins = useFilePins(taskId)
  useEffect(() => {
    void reloadPins(taskId)
  }, [taskId])
  return pins
}

/** The pin of a file, if it has one. */
export const pinOf = (pins: FilePins | null, target: { root: string; path: string }): FilePin | undefined =>
  pins?.pins.find((pin) => pin.root === target.root && pin.path === target.path)

/** Whether the agent has as many pins as it keeps. */
export const pinsFull = (pins: FilePins | null) => pins !== null && pins.pins.length >= pins.max

/** Pins or unpins a file; a refusal, such as a full list, stays on screen until dismissed. */
export async function setPinned(taskId: string, target: { root: string; path: string }, pin: boolean): Promise<void> {
  const current = pinOf(loaded.get(taskId) ?? null, target)
  try {
    if (pin) {
      await apiPost(pinsPath(taskId), { root: target.root, path: target.path })
    } else if (current !== undefined) {
      await apiDelete(`${pinsPath(taskId)}/${String(current.id)}`)
    }
  } catch (e) {
    toast.error(errorText(e))
  }
  await reloadPins(taskId)
}

/** Clears a pinned file's changed mark, as the user just saw it, while it is still pinned. */
async function markPinSeen(taskId: string, id: number): Promise<void> {
  if (loaded.get(taskId)?.pins.some((pin) => pin.id === id) !== true) {
    return
  }
  try {
    await apiPost(`${pinsPath(taskId)}/${String(id)}/seen`)
  } catch {
    return
  }
  await reloadPins(taskId)
}

/** Marks the open file seen when it opens and again when it closes, if it is pinned. */
export function useSeenWhileOpen(taskId: string, target: { root: string; path: string } | null): void {
  const id = pinOf(useLoadedFilePins(taskId), target ?? { root: '', path: '' })?.id
  useEffect(() => {
    if (id === undefined) {
      return undefined
    }
    void markPinSeen(taskId, id)
    return () => {
      void markPinSeen(taskId, id)
    }
  }, [taskId, id])
}
