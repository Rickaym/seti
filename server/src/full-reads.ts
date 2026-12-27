/** Transcripts read whole at one time: more would fill the heap and hold up the database. */
const AT_ONCE = 3

let reading = 0
/** Who waits for a slot; the last asked for goes first, since somebody wants it now. */
const waiting = new Map<string, () => void>()

/** Moves a task that waits for its slot to the front. */
export function hurryFullRead(taskId: string): void {
  const go = waiting.get(taskId)
  if (go !== undefined) {
    waiting.delete(taskId)
    waiting.set(taskId, go)
  }
}

/** Runs one task's read of its whole transcript once a slot is free; one read per task at a time. */
export async function fullRead(taskId: string, read: () => Promise<void>): Promise<void> {
  if (reading >= AT_ONCE) {
    await new Promise<void>((resolve) => waiting.set(taskId, resolve))
  } else {
    reading += 1
  }
  try {
    await read()
  } finally {
    const next = [...waiting].at(-1)
    if (next === undefined) {
      reading -= 1
    } else {
      waiting.delete(next[0])
      next[1]()
    }
  }
}
