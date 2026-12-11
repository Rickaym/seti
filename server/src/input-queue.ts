import type { InputContent, InputPriority, SessionInput } from './runtimes/adapter.js'

const withPreface = (text: string, content: InputContent): InputContent => ({
  ...content,
  text: content.text === '' ? text : `${text}\n\n${content.text}`,
})

/** The inputs of one session, handed over as they come until the queue is closed. */
export class InputQueue implements AsyncIterable<SessionInput> {
  private readonly waiting: SessionInput[]
  private readonly sent: SessionInput[]
  private wake: (() => void) | null = null
  private closed = false
  /** Text that goes before the next input pushed, once. */
  private preface: string | null = null

  constructor(replayed: readonly SessionInput[] = []) {
    this.waiting = [...replayed]
    this.sent = [...replayed]
  }

  /** Puts the text before the first input still waiting, or before the next one pushed. */
  prefaceFirst(text: string): void {
    const first = this.waiting[0]
    if (first === undefined) {
      this.preface = text
      return
    }
    const prefaced = { ...first, content: withPreface(text, first.content) }
    this.waiting[0] = prefaced
    this.sent[this.sent.indexOf(first)] = prefaced
  }

  push(content: InputContent, id: string, priority?: InputPriority): void {
    const text = this.preface
    this.preface = null
    const body = text === null ? content : withPreface(text, content)
    const input: SessionInput = { id, content: body, ...(priority === undefined ? {} : { priority }) }
    this.waiting.push(input)
    this.sent.push(input)
    this.wakeUp()
  }

  close(): void {
    this.closed = true
    this.wakeUp()
  }

  /** Closes this queue and returns one that hands over the same inputs again. */
  replay(): InputQueue {
    this.close()
    const again = new InputQueue(this.sent)
    again.preface = this.preface
    return again
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SessionInput> {
    for (;;) {
      const next = this.waiting.shift()
      if (next !== undefined) {
        yield next
        continue
      }
      if (this.closed) {
        return
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve
      })
    }
  }

  private wakeUp(): void {
    const wake = this.wake
    this.wake = null
    wake?.()
  }
}
