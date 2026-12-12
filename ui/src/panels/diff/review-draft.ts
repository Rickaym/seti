import { useSyncExternalStore } from 'react'
import { sendDraftAsUser } from '@/hooks/usePendingSends'
import { COMMENT_MAX, composeReview, type LineAnchor, type LineNote, NOTE_MAX, type ReviewDraft } from './line-notes'

const PREFIX = 'seti.review.'
/** The most notes one draft keeps, so storage cannot fill from one review. */
const NOTES_MAX = 200

export interface ReviewState {
  draft: ReviewDraft
  sending: boolean
}

const EMPTY: ReviewState = { draft: { notes: [], comment: '' }, sending: false }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isAnchor = (value: unknown): value is LineAnchor =>
  isRecord(value) && (value.side === 'old' || value.side === 'new') && Number.isInteger(value.line)

function isNote(value: unknown): value is LineNote {
  if (!isRecord(value)) {
    return false
  }
  const texts = [value.id, value.clone, value.root, value.path, value.quote, value.text]
  return (
    texts.every((text) => typeof text === 'string') &&
    isAnchor(value.from) &&
    isAnchor(value.to) &&
    typeof value.changed === 'boolean'
  )
}

/** The draft kept for the agent; storage that throws or holds something else gives an empty one. */
function load(taskId: string): ReviewDraft {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PREFIX + taskId) ?? 'null')
    if (!isRecord(parsed) || !Array.isArray(parsed.notes)) {
      return EMPTY.draft
    }
    const notes = parsed.notes.filter(isNote).slice(0, NOTES_MAX)
    return { notes, comment: typeof parsed.comment === 'string' ? parsed.comment.slice(0, COMMENT_MAX) : '' }
  } catch {
    return EMPTY.draft
  }
}

function save(taskId: string, draft: ReviewDraft): void {
  try {
    if (draft.notes.length === 0 && draft.comment.trim() === '') {
      localStorage.removeItem(PREFIX + taskId)
    } else {
      localStorage.setItem(PREFIX + taskId, JSON.stringify(draft))
    }
  } catch {
    // Storage can be blocked or full; the draft then lasts until the page reloads.
  }
}

const states = new Map<string, ReviewState>()
const listeners = new Map<string, Set<() => void>>()

const stateOf = (taskId: string): ReviewState => {
  let state = states.get(taskId)
  if (state === undefined) {
    const draft = load(taskId)
    state = draft.notes.length === 0 && draft.comment === '' ? EMPTY : { draft, sending: false }
    states.set(taskId, state)
  }
  return state
}

function put(taskId: string, next: ReviewState): void {
  const current = stateOf(taskId)
  if (next.draft !== current.draft) {
    save(taskId, next.draft)
  }
  states.set(taskId, next)
  for (const listener of listeners.get(taskId) ?? []) {
    listener()
  }
}

const edit = (taskId: string, change: (draft: ReviewDraft) => ReviewDraft) => {
  const state = stateOf(taskId)
  put(taskId, { ...state, draft: change(state.draft) })
}

const editNotes = (taskId: string, change: (notes: LineNote[]) => LineNote[]) => {
  edit(taskId, (draft) => ({ ...draft, notes: change(draft.notes) }))
}

function subscribe(taskId: string, listener: () => void): () => void {
  const set = listeners.get(taskId) ?? new Set()
  set.add(listener)
  listeners.set(taskId, set)
  return () => {
    set.delete(listener)
  }
}

/** The agent's review draft and whether it is being sent, kept in step with every change. */
export function useReview(taskId: string): ReviewState {
  return useSyncExternalStore(
    (listener) => subscribe(taskId, listener),
    () => stateOf(taskId),
  )
}

export type NewNote = Omit<LineNote, 'id' | 'changed'>

/** What the Diff tab changes in an agent's draft review. */
export const review = {
  add: (taskId: string, note: NewNote): void => {
    const added: LineNote = { ...note, text: note.text.slice(0, NOTE_MAX), id: crypto.randomUUID(), changed: false }
    editNotes(taskId, (notes) => [...notes, added].slice(-NOTES_MAX))
  },
  update: (taskId: string, id: string, change: Partial<Pick<LineNote, 'to' | 'text'>>): void => {
    editNotes(taskId, (notes) =>
      notes.map((note) =>
        note.id === id ? { ...note, ...change, text: (change.text ?? note.text).slice(0, NOTE_MAX) } : note,
      ),
    )
  },
  remove: (taskId: string, id: string): void => {
    editNotes(taskId, (notes) => notes.filter((note) => note.id !== id))
  },
  /** Records which notes' lines changed under them; a note not named keeps its mark. */
  markChanged: (taskId: string, marks: ReadonlyMap<string, boolean>): void => {
    const { notes } = stateOf(taskId).draft
    if (notes.every((note) => (marks.get(note.id) ?? note.changed) === note.changed)) {
      return
    }
    editNotes(taskId, (all) => all.map((note) => ({ ...note, changed: marks.get(note.id) ?? note.changed })))
  },
  comment: (taskId: string, comment: string): void => {
    edit(taskId, (draft) => ({ ...draft, comment: comment.slice(0, COMMENT_MAX) }))
  },
  discard: (taskId: string): void => {
    put(taskId, { draft: EMPTY.draft, sending: stateOf(taskId).sending })
  },
  /**
   * Sends the draft as the user's own message, queued while the agent is busy. Once the server
   * took it the notes it carried go; on failure the draft stays. Resolves with why it failed.
   */
  send: async (taskId: string): Promise<string | null> => {
    const { draft, sending } = stateOf(taskId)
    const text = composeReview(draft)
    if (text === null || sending) {
      return text === null ? 'There are no notes to send' : null
    }
    put(taskId, { draft, sending: true })
    const error = await sendDraftAsUser(taskId, text)
    const sent = new Set(draft.notes.map((note) => note.id))
    const now = stateOf(taskId).draft
    const after =
      error === null
        ? {
            notes: now.notes.filter((note) => !sent.has(note.id)),
            comment: now.comment === draft.comment ? '' : now.comment,
          }
        : now
    put(taskId, { draft: after, sending: false })
    return error
  },
}
