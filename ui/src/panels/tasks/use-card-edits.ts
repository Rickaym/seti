import type { AnswerPermissionInput, PermissionRequest } from '@seti/shared'
import { useState } from 'react'
import { useMessageEdit } from '@/hooks/useMessageEdit'
import { useCallFields } from '@/panels/tasks/use-call-fields'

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
      if (draft?.state.edited === true) {
        fields.set(draft.message.edit.field, draft.value)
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
