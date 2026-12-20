import { createHash } from 'node:crypto'
import { tasks } from './db.js'
import { instructionVersions } from './instruction-files.js'
import { userPackState } from './seti-guide.js'

export async function livePacks(taskId: string, previous?: string) {
  const [{ text, compact }, task] = await Promise.all([userPackState(taskId), tasks.get(taskId)])
  const files = createHash('sha256')
    .update(JSON.stringify(task === undefined ? [] : instructionVersions(task)))
    .digest('hex')
  const packs = createHash('sha256')
    .update(text ?? '')
    .digest('hex')
  const stamp = `${packs}.${files}`
  if (previous === undefined || previous === stamp) {
    return { stamp, note: null }
  }
  const [priorPacks, priorFiles] = previous.split('.')
  const fileNote =
    priorFiles !== undefined && priorFiles !== files
      ? 'Seti detected a change to runtime instruction files. Recheck the applicable instructions in your workspace and disregard removed ones.'
      : null
  if (priorPacks === packs) {
    return { stamp, note: fileNote }
  }
  const body = compact ?? 'No role or reference packs are assigned.'
  return {
    stamp,
    note: [
      fileNote,
      `SETI updated your role or reference packs. Replace previous pack instructions with the following.\n\n${
        body
      }\n\nEnd of SETI update.`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  }
}
