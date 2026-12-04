import type { ModFileSave } from '@seti/mod-api'

/** Unsaved work this browser keeps for one file, and the version of the file it was drawn on. */
export interface Unsaved {
  text: string
  baseHash: string | null
}

/** Where this browser keeps unsaved work across reloads; storage that throws keeps nothing. */
export interface UnsavedStore {
  read: () => Unsaved | null
  write: (unsaved: Unsaved | null) => void
}

/**
 * `saved` when the file holds the canvas, `unsaved` while a save waits or runs, `failed` while
 * saves fail and retry, `changed` when the file changed on disk under unsaved work, and
 * `readonly` when there is no save.
 */
export type DocStatus = 'saved' | 'unsaved' | 'failed' | 'changed' | 'readonly'

export interface DocState {
  status: DocStatus
  /** Why the last save failed, while `failed`. */
  failure: string | null
}

/** What to do with text Seti read from the file: show it, or nothing because the canvas has it. */
export type Incoming = 'load' | 'same' | 'changed'

interface DocOptions {
  /** False for a file the user may not write, which the canvas only shows. */
  writable: boolean
  unsaved: UnsavedStore
  /** How long editing pauses before a save, and how long a failed save waits to retry. */
  delayMs: number
  retryMs: number
  errorText: (error: unknown) => string
}

/** One drawing file's saves: debounced, against the version it was drawn on, never over news. */
export class DrawingDoc {
  private baseHash: string | null = null
  /** The text the file holds as far as the canvas knows: loaded or last saved. */
  private fileText: string | null = null
  private pending: string | null = null
  /** The file's text and hash when it changed on disk under unsaved work. */
  private theirs: { text: string; hash: string | null } | null = null
  /** The text a save is writing now, or null. */
  private saving: string | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private state: DocState
  private readonly listeners = new Set<() => void>()
  private readonly options: DocOptions
  private save: ModFileSave | null = null
  private attached = true

  constructor(options: DocOptions) {
    this.options = options
    this.state = { status: options.writable ? 'saved' : 'readonly', failure: null }
  }

  /** The save to write with from now on, as the viewer gets a new one. */
  setSave(save: ModFileSave | null): void {
    this.save = save
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  readonly get = () => this.state

  /**
   * Starts from the file as Seti read it, or from this browser's unsaved work when there is some;
   * answers the text the canvas shows first.
   */
  open(text: string, hash: string | null): string {
    this.baseHash = hash
    this.fileText = text
    const kept = this.options.writable ? this.options.unsaved.read() : null
    if (kept === null || kept.text === text) {
      this.options.unsaved.write(null)
      return text
    }
    this.pending = kept.text
    if (kept.baseHash === hash) {
      this.schedule(0)
    } else {
      this.theirs = { text, hash }
      this.set({ status: 'changed', failure: null })
    }
    return kept.text
  }

  /** The file as Seti read it again, after a save or a change on disk. */
  incoming(text: string, hash: string | null): Incoming {
    if (hash === this.baseHash || text === this.fileText || text === this.saving) {
      this.baseHash = hash
      return 'same'
    }
    if (this.pending === null && this.saving === null) {
      this.baseHash = hash
      this.fileText = text
      return 'load'
    }
    this.theirs = { text, hash }
    this.set({ status: 'changed', failure: null })
    return 'changed'
  }

  /** The canvas now draws `text`; saves it once editing pauses. */
  edit(text: string): void {
    if (!this.options.writable || text === (this.pending ?? this.fileText)) {
      return
    }
    this.pending = text
    this.options.unsaved.write({ text, baseHash: this.baseHash })
    if (this.state.status === 'saved') {
      this.set({ status: 'unsaved', failure: null })
    }
    this.schedule(this.options.delayMs)
  }

  /** Saves now what waits, unless the file changed under it. */
  async flush(): Promise<void> {
    clearTimeout(this.timer)
    const save = this.save
    const text = this.pending
    if (save === null || text === null || this.saving !== null || this.theirs !== null) {
      return
    }
    this.saving = text
    try {
      const hash = await save(text, this.baseHash)
      this.saving = null
      if (hash === null) {
        this.set({ status: 'changed', failure: null })
        return
      }
      this.saved(text, hash)
    } catch (e) {
      this.saving = null
      this.set({ status: 'failed', failure: this.options.errorText(e) })
      this.schedule(this.options.retryMs)
    }
  }

  /** Drops the canvas's unsaved work for the file on disk; answers the text to show. */
  takeTheirs(): string | null {
    const theirs = this.theirs
    if (theirs === null) {
      return null
    }
    this.theirs = null
    this.pending = null
    this.baseHash = theirs.hash
    this.fileText = theirs.text
    this.options.unsaved.write(null)
    this.set({ status: this.options.writable ? 'saved' : 'readonly', failure: null })
    return theirs.text
  }

  /** Writes the canvas over the file that changed on disk. */
  async keepMine(): Promise<void> {
    const theirs = this.theirs
    if (theirs === null) {
      return
    }
    this.theirs = null
    this.baseHash = theirs.hash
    this.fileText = theirs.text
    this.set({ status: 'unsaved', failure: null })
    await this.flush()
  }

  /** Whether the file changed on disk and its new text is known, so Keep can write over it. */
  readonly canKeep = () => this.theirs !== null

  /** The canvas shows the file, so waiting saves run and failed ones retry. */
  attach(): void {
    this.attached = true
  }

  /** The canvas went away: what waits is saved now by the caller, and nothing retries later. */
  detach(): void {
    this.attached = false
    clearTimeout(this.timer)
  }

  private saved(text: string, hash: string): void {
    this.baseHash = hash
    this.fileText = text
    if (this.pending === text) {
      this.pending = null
      this.options.unsaved.write(null)
      this.set({ status: 'saved', failure: null })
      return
    }
    this.options.unsaved.write(this.pending === null ? null : { text: this.pending, baseHash: hash })
    this.schedule(this.options.delayMs)
  }

  private schedule(delayMs: number): void {
    clearTimeout(this.timer)
    if (!this.attached) {
      return
    }
    this.timer = setTimeout(() => {
      void this.flush()
    }, delayMs)
  }

  private set(state: DocState): void {
    this.state = state
    for (const listener of this.listeners) {
      listener()
    }
  }
}
