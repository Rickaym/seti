import { userTextOf, type TaskInput, type UserWordsReceipt } from '@seti/shared'
import { userWords } from './store/user-words.js'
import { clean, ownPart } from './user-receipts.js'
import { newSeal, type FrameContext, type LaterWords } from './user-words-frame.js'

/** How many of the user's later messages a receipt shows word for word, and how much of each. */
const LATER_SHOWN = 2
const LATER_CHARS = 600

const cut = (text: string) =>
  text.length <= LATER_CHARS ? text : `${text.slice(0, LATER_CHARS).trimEnd()}\n[... cut by Seti]`

/** What the user wrote to the citing agent after the cited words, read now, queued messages too. */
async function laterWords(receipt: UserWordsReceipt): Promise<LaterWords> {
  const [count, first] = await Promise.all([
    userWords.laterCount(receipt.task_id, receipt.said_at),
    userWords.laterFirst(receipt.task_id, receipt.said_at, LATER_SHOWN),
  ])
  const entries = [
    ...first.messages.map((row) => ({ said_at: row.said_at, text: ownPart(row.text) })),
    ...first.answers.map((row) => ({
      said_at: row.said_at,
      text: userTextOf({ kind: 'answer', words: row.answer.other ?? '', picked: row.answer.selected }),
    })),
  ]
  const shown = entries.toSorted((a, b) => Date.parse(a.said_at) - Date.parse(b.said_at)).slice(0, LATER_SHOWN)
  return { count, first: shown.map((entry) => ({ said_at: entry.said_at, text: cut(clean(entry.text)) })) }
}

/** A fresh seal and what the user wrote since each receipt, for one rendering of a turn's updates. */
export async function frameContext(inputs: readonly TaskInput[]): Promise<FrameContext> {
  const later = new Map<number, LaterWords>()
  for (const input of inputs) {
    if (input.source === 'team' && input.receipt !== undefined) {
      later.set(input.message_id, await laterWords(input.receipt))
    }
  }
  return { seal: newSeal(), later }
}
