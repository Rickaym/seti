import { fullRead, hurryFullRead } from './full-reads.js'
import { eachMessageAfter } from './message-pages.js'
import { emptyFold, savedFolds, type Folded } from './saved-folds.js'

/** Which of a task's folded views the messages stored since the last look changed. */
export interface FoldChanges {
  subtasks: boolean
  todos: boolean
}

export const UNCHANGED: FoldChanges = { subtasks: false, todos: false }

/** New messages are saved together, this long after the first of them. */
const SAVE_MS = 60_000
/** A transcript with more messages to read than this waits for its turn. */
const LONG_READ = 200

/** One task's fold: read from its saved copy once, then kept up with the messages stored since. */
export class TaskFold {
  private fold = emptyFold()
  private loaded = false
  /** The fold may be saved: no message it was folded from can still change. */
  private keep = false
  private dropped = false
  private saving: NodeJS.Timeout | null = null
  /** Catch-ups run one at a time, so no message is folded in twice. */
  private last: Promise<FoldChanges> = Promise.resolve(UNCHANGED)
  private readonly taskId: string

  constructor(taskId: string) {
    this.taskId = taskId
  }

  /** The fold with every message stored so far. */
  async current(): Promise<Folded> {
    await this.catchUp()
    return this.fold
  }

  /** Folds messages stored since the last look in, and says what they changed. */
  async catchUp(): Promise<FoldChanges> {
    const run = async () => (this.loaded ? this.readNew() : this.load())
    hurryFullRead(this.taskId)
    const next = this.last.then(run, run)
    this.last = next
    return next
  }

  /** Stops saving it, in memory and for the next start. */
  async drop(): Promise<void> {
    this.dropped = true
    clearTimeout(this.saving ?? undefined)
    await savedFolds.drop(this.taskId)
  }

  /** Starts from the fold an earlier run saved, else reads the whole transcript. */
  private async load(): Promise<FoldChanges> {
    const { fold, keep, unread } = await savedFolds.read(this.taskId)
    this.fold = fold
    this.keep = keep
    let changed = UNCHANGED
    const read = async () => {
      changed = await this.readNew()
    }
    await (unread > LONG_READ ? fullRead(this.taskId, read) : read())
    this.loaded = true
    return changed
  }

  private async readNew(): Promise<FoldChanges> {
    const { fold } = this
    const changed = { ...UNCHANGED }
    const before = fold.rows
    await eachMessageAfter(this.taskId, fold.subtasks.lastId, (row) => {
      fold.rows += 1
      changed.subtasks = fold.subtasks.apply(row) || changed.subtasks
      changed.todos = fold.todos.apply(row) || changed.todos
      fold.shells.apply(row)
    })
    if (fold.rows > before) {
      this.saveSoon(fold.rows - before)
    }
    return changed
  }

  /** A long read is saved at once, since repeating it is what a saved fold is for. */
  private saveSoon(read: number): void {
    if (read > LONG_READ) {
      void this.save()
      return
    }
    this.saving ??= setTimeout(() => {
      this.saving = null
      void this.save()
    }, SAVE_MS).unref()
  }

  private async save(): Promise<void> {
    if (this.keep && !this.dropped) {
      await savedFolds.write(this.taskId, this.fold)
    }
  }
}
