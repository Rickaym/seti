import type { PermissionRequest } from '@seti/shared'
import { useState } from 'react'
import { editableMessage, messageState, type EditableMessage, type MessageState } from '@/lib/message-edit'

/** The user's text for a send's message, edited where the request quotes it. */
export interface MessageDraft {
  message: EditableMessage
  value: string
  /** An email's subject as the user edits it; null when the call sets none. */
  subject: string | null
  state: MessageState
  /** Whether the send goes with the arguments that keep its line breaks. */
  keep: boolean
  setKeep: (keep: boolean) => void
  set: (value: string) => void
  setSubject: (subject: string) => void
  /** Puts the message and subject back as the agent wrote them. */
  reset: () => void
  /** What an answer carries: the edited text and subject, each only when the user changed it. */
  answer: () => { text?: string; subject?: string; keep_breaks?: boolean }
}

/** The draft of a request's message, or null when the request offers no edit in place. */
export function useMessageEdit(request: PermissionRequest | null): MessageDraft | null {
  const [message] = useState(() => editableMessage(request))
  const [value, setValue] = useState(message?.original ?? '')
  const [subject, setSubject] = useState(message?.subject ?? null)
  const [keep, setKeep] = useState(false)
  if (message === null) {
    return null
  }
  const state = messageState(message, value, subject)
  return {
    message,
    value,
    subject,
    state,
    keep,
    setKeep,
    set: setValue,
    setSubject,
    reset: () => {
      setValue(message.original)
      setSubject(message.subject)
    },
    answer: () => ({
      ...(state.body ? { text: value } : {}),
      ...(subject !== null && subject !== message.subject ? { subject } : {}),
      ...(keep ? { keep_breaks: true } : {}),
    }),
  }
}
