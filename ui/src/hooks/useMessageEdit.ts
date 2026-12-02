import type { PermissionRequest } from '@seti/shared'
import { useState } from 'react'
import { editableMessage, messageState, type EditableMessage, type MessageState } from '@/lib/message-edit'

/** The user's text for a send's message, edited where the request quotes it. */
export interface MessageDraft {
  message: EditableMessage
  value: string
  state: MessageState
  set: (value: string) => void
  /** What an answer carries: the edited text, or nothing when the message is as the agent wrote it. */
  answer: () => { text: string } | Record<string, never>
}

/** The draft of a request's message, or null when the request offers no edit in place. */
export function useMessageEdit(request: PermissionRequest | null): MessageDraft | null {
  const [message] = useState(() => editableMessage(request))
  const [value, setValue] = useState(message?.original ?? '')
  if (message === null) {
    return null
  }
  const state = messageState(message, value)
  return {
    message,
    value,
    state,
    set: setValue,
    answer: () => (state.edited ? { text: value } : {}),
  }
}
