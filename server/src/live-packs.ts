import { createHash } from 'node:crypto'
import { userPackPrompt } from './seti-guide.js'

export async function livePacks(taskId: string, previous?: string) {
  const text = await userPackPrompt(taskId)
  const stamp = createHash('sha256')
    .update(text ?? '')
    .digest('hex')
  if (previous === undefined || previous === stamp) {
    return { stamp, note: null }
  }
  const current = text ?? 'No role or reference packs are assigned.'
  const body =
    current.length > 8192 ? 'Read task.md and its linked packs in the SETI workspace before continuing.' : current
  return {
    stamp,
    note: `SETI updated your role or reference packs. Replace previous pack instructions with the following.\n\n${
      body
    }\n\nEnd of SETI update.`,
  }
}
