import { ShellIndex, type SavedShells } from './background-shells.js'
import { foldVersion } from './fold-version.js'
import { cache } from './redis.js'
import { foldCheck } from './store/fold-check.js'
import { SubtaskIndex, type SavedSubtasks } from './subtasks.js'
import { TodoIndex, type SavedTodos } from './todos.js'

/** What one task's messages fold into: its subtasks, its agent's todo list and its shells. */
export interface Folded {
  subtasks: SubtaskIndex
  todos: TodoIndex
  shells: ShellIndex
  /** How many messages were folded in, which a saved fold is checked by. */
  rows: number
}

interface Saved {
  version: string | null
  rows: number
  subtasks: SavedSubtasks
  todos: SavedTodos
  shells: SavedShells
}

/** A resting agent keeps its saved fold this long; after that its transcript is read again. */
const KEEP_S = 30 * 24 * 60 * 60
/** A larger fold is not saved: the text would crowd out what else the cache holds. */
const MAX_CHARS = 8_000_000

const keyOf = (taskId: string) => `fold:${taskId}`

export const emptyFold = (): Folded => ({
  subtasks: new SubtaskIndex(),
  todos: new TodoIndex(),
  shells: new ShellIndex(),
  rows: 0,
})

/** A fold to go on from, whether it may be saved, and about how many messages it still misses. */
interface Start {
  fold: Folded
  keep: boolean
  unread: number
}

/**
 * Folds kept in Redis across restarts, with only what the views show. One is read back only by
 * the code that saved it, and only while the task still has the messages it was folded from.
 */
export const savedFolds = {
  /** The task's saved fold, or an empty one when none matches its messages. */
  read: async (taskId: string): Promise<Start> => {
    const [saved, version] = await Promise.all([cache.get<Saved>(keyOf(taskId)), foldVersion()])
    const check = await foldCheck(taskId, saved?.subtasks.lastId ?? 0)
    const keep = version !== null && !check.sweeping
    if (!keep || saved?.version !== version || check.rows !== saved.rows) {
      return { fold: emptyFold(), keep, unread: check.rows + check.newer }
    }
    const fold = {
      subtasks: SubtaskIndex.from(saved.subtasks),
      todos: TodoIndex.from(saved.todos),
      shells: ShellIndex.from(saved.shells),
      rows: saved.rows,
    }
    return { fold, keep, unread: check.newer }
  },
  write: async (taskId: string, fold: Folded): Promise<void> => {
    const version = await foldVersion()
    const saved = (): Saved => ({
      version,
      rows: fold.rows,
      subtasks: fold.subtasks.save(),
      todos: fold.todos.save(),
      shells: fold.shells.save(),
    })
    // Read as it is written: the fold may take in more messages while Redis connects.
    await cache.set(keyOf(taskId), { toJSON: saved }, KEEP_S, MAX_CHARS)
  },
  drop: async (taskId: string): Promise<void> => cache.del(keyOf(taskId)),
}
