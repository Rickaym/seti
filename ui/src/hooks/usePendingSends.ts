import type { SendMessageInput } from '@seti/shared'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import { apiSend, errorText } from '@/api'
import { appLink } from '@/lib/app-link'
import {
  createPendingStore,
  type NewSend,
  type PendingSend,
  type PendingSnapshot,
  type PendingStore,
  type PostSend,
} from '@/lib/pending-sends'
import { linkConnectivity } from '@/lib/send-retry'

const connectivity = linkConnectivity(appLink)

const postTo =
  (taskId: string): PostSend =>
  async (send, onRetrying) => {
    const body = {
      prompt: send.prompt,
      interrupt: send.interrupt,
      client_id: send.clientId,
      ...(send.attachments.length === 0 ? {} : { attachments: send.attachments }),
      ...(send.via === undefined ? {} : { via: send.via }),
    } satisfies SendMessageInput
    try {
      await apiSend(`/tasks/${taskId}/messages`, body, { connectivity, onRetrying })
      return null
    } catch (e) {
      return errorText(e)
    }
  }

/** One store per task for the page's life, so sends carry on while another task is open. */
const stores = new Map<string, PendingStore>()

function pendingStore(taskId: string): PendingStore {
  let store = stores.get(taskId)
  if (store === undefined) {
    store = createPendingStore(taskId, { post: postTo(taskId) })
    stores.set(taskId, store)
  }
  return store
}

/** Resolves null once the server took the message, or with why it gave up on it. */
async function settled(store: PendingStore, clientId: string): Promise<string | null> {
  return new Promise((resolve) => {
    const stop = store.subscribe(() => {
      const send = store.snapshot().sends.find((other) => other.clientId === clientId)
      if (send?.state === 'sending' || send?.state === 'retrying') {
        return
      }
      stop()
      resolve(send?.state === 'failed' ? (send.error ?? 'The message could not be sent') : null)
    })
  })
}

/**
 * Sends text to the task as the user's own message, as its reply box does, queued while it runs.
 * Resolves null once the server took it, or with the reason when it could not be sent.
 */
export async function sendAsUser(taskId: string, text: string): Promise<string | null> {
  const store = pendingStore(taskId)
  return settled(store, store.add({ text, prompt: text, attachments: [], files: [], interrupt: false }))
}

/** As sendAsUser, but a message that fails leaves the transcript, for a caller that keeps a draft. */
export async function sendDraftAsUser(taskId: string, text: string): Promise<string | null> {
  const store = pendingStore(taskId)
  const clientId = store.add({ text, prompt: text, attachments: [], files: [], interrupt: false })
  const error = await settled(store, clientId)
  if (error !== null) {
    store.discard(clientId)
  }
  return error
}

/** Shows a new agent's first message in its transcript until the server's row of it arrives. */
export function showFirstMessage(taskId: string, clientId: string, text: string): void {
  pendingStore(taskId).show(clientId, text)
}

/** Sends a message from the Share page as the user's own, through the reply box's queue. */
export function sendShared(taskId: string, send: Omit<NewSend, 'interrupt' | 'via'>): void {
  pendingStore(taskId).add({ ...send, interrupt: false, via: 'share' })
}

export interface PendingSends extends PendingSnapshot {
  store: PendingStore
}

/** The task's messages that the server has not confirmed yet, and the store that sends them. */
export function usePendingSends(taskId: string): PendingSends {
  const store = pendingStore(taskId)
  const snapshot = useSyncExternalStore(store.subscribe, store.snapshot)
  return { store, ...snapshot }
}

/**
 * Puts each message the store hands back into the reply box, before what was typed since, and
 * gives its files to `restoreFiles`. Returns the draft as last rendered.
 */
export function useTakeBack(
  store: PendingStore,
  draft: string,
  setDraft: (text: string) => void,
  restoreFiles?: (files: PendingSend['files']) => void,
): RefObject<string> {
  const latest = useRef(draft)
  useLayoutEffect(() => {
    latest.current = draft
  })
  const takeBack = useEffectEvent((send: PendingSend) => {
    const typed = latest.current
    setDraft(typed.trim() === '' ? send.text : `${send.text}\n${typed}`)
    restoreFiles?.(send.files)
  })
  useEffect(
    () =>
      store.onEdit((send) => {
        takeBack(send)
      }),
    [store],
  )
  return latest
}
