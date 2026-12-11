import { RESENT_NOTE, type WireRow } from '@seti/shared'

export type SetiPayload = Extract<WireRow, { kind: 'seti' }>['payload']

export const isFailureNote = (note: SetiPayload) =>
  note.memory === undefined &&
  note.session === undefined &&
  note.stopped !== true &&
  note.seti_control === undefined &&
  note.bypass === undefined &&
  note.setting === undefined &&
  note.resumed !== true &&
  note.timed_out === undefined &&
  note.away === undefined &&
  note.refused_host === undefined &&
  note.edited === undefined &&
  note.error !== RESENT_NOTE

/** The failed turn no message has followed yet, which the notice under the transcript shows. */
export function openFailure(messages: readonly WireRow[]): number | null {
  for (const row of messages.toReversed()) {
    if (row.kind === 'prompt') {
      return null
    }
    if (row.kind === 'seti' && isFailureNote(row.payload)) {
      return row.id
    }
  }
  return null
}

/** The note of a memory cap that ended the latest turn, which names the cause its error does not. */
export function memoryStop(messages: readonly WireRow[]): string | null {
  for (const row of messages.toReversed()) {
    if (row.kind === 'prompt') {
      return null
    }
    if (row.kind === 'seti' && row.payload.memory !== undefined && row.payload.ended_turn === true) {
      return row.payload.error
    }
  }
  return null
}
