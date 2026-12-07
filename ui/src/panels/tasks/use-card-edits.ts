import { emailHtml, type AnswerPermissionInput, type PermissionRequest } from '@seti/shared'
import { useState } from 'react'
import { useMessageEdit, type MessageDraft } from '@/hooks/useMessageEdit'
import { useCallFields } from '@/panels/tasks/use-call-fields'

/** The in-place edits the full form starts from: the message, its HTML, the subject, kept breaks. */
function carryOver(draft: MessageDraft, set: (field: string, value: string) => void): void {
  const { edit, subject } = draft.message
  if (draft.state.body) {
    set(edit.field, draft.value)
    if (edit.html !== null) {
      set(edit.html, emailHtml(draft.value))
    }
  }
  if (edit.subject !== null && draft.subject !== null && draft.subject !== subject) {
    set(edit.subject, draft.subject)
  }
  if (draft.keep) {
    for (const [key, value] of Object.entries(draft.message.breaks?.args ?? {})) {
      set(key, value)
    }
  }
}

/**
 * A card's edits: the message edited where it is quoted, or every text field once Edit opens the
 * full form, which starts from the message as edited so far.
 */
export function useCardEdits(request: PermissionRequest) {
  const fields = useCallFields(request)
  const draft = useMessageEdit(request)
  const [editing, setEditing] = useState(request.editable && request.kind === 'review' && request.plain?.sends !== true)
  const inPlace = editing ? null : draft
  const edited = Object.keys(fields.changed)
  return {
    fields,
    editing,
    edited,
    inPlace,
    /** The edited message cannot go as it is, so Send waits. */
    stopped: inPlace !== null && inPlace.state.problem !== null,
    open: () => {
      if (draft !== null) {
        carryOver(draft, fields.set)
      }
      setEditing(true)
    },
    /** What an answer carries of the edits; the card shows a careful edit, so it may send it. */
    answer: (): Partial<AnswerPermissionInput> => {
      if (inPlace !== null) {
        return { ...inPlace.answer(), careful: true }
      }
      return edited.length > 0 ? { fields: fields.changed } : {}
    },
  }
}
