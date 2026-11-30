import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { sample, type Sample } from './probe.js'

type Detail = Record<string, unknown>

/** One thing seen: a page sample or page event, an event on the EA's side, or a step of the rig. */
export interface Row extends Detail {
  t: number
  source: 'page' | 'ea' | 'rig'
  kind: string
}

export interface Check {
  name: string
  ok: boolean
  detail: string
}

const SAMPLE_MS = 1000
const words = (text: unknown) => String(text).toLowerCase()

/** Everything one scenario saw, in time order, and the questions its checks ask of it. */
export class Timeline {
  readonly rows: Row[] = []
  private timer: NodeJS.Timeout | undefined
  private eaSeen = 0
  private sampling = false

  readonly dir: string
  private readonly fakes: string

  constructor(fakes: string, dir: string) {
    this.fakes = fakes
    this.dir = dir
    fs.mkdirSync(dir, { recursive: true })
  }

  /** Skips the EA events of earlier scenarios. */
  async begin(): Promise<void> {
    this.eaSeen = ((await (await fetch(`${this.fakes}/pilot/events`)).json()) as unknown[]).length
    this.mark('begin')
  }

  mark(kind: string, detail: Detail = {}): number {
    const t = Date.now()
    this.rows.push({ t, source: 'rig', kind, ...detail })
    return t
  }

  watch(page: Page): void {
    this.timer = setInterval(() => {
      if (this.sampling) {
        return
      }
      this.sampling = true
      void sample(page)
        .then((seen) => {
          this.add(seen)
        })
        .catch(() => undefined)
        .finally(() => {
          this.sampling = false
        })
    }, SAMPLE_MS)
  }

  private add(seen: Sample): void {
    const { events, ...rest } = seen
    for (const event of events) {
      this.rows.push({ source: 'page', ...event })
    }
    this.rows.push({ source: 'page', kind: 'sample', ...rest })
  }

  async pull(): Promise<void> {
    const events = (await (await fetch(`${this.fakes}/pilot/events?since=${String(this.eaSeen)}`)).json()) as Row[]
    this.eaSeen += events.length
    for (const event of events) {
      this.rows.push({ ...event, source: 'ea' })
    }
    this.rows.sort((a, b) => a.t - b.t)
  }

  async stop(): Promise<void> {
    clearInterval(this.timer)
    await this.pull()
  }

  samples(from = 0, to = Infinity): (Row & Partial<Sample>)[] {
    return this.rows.filter((row) => row.kind === 'sample' && row.t >= from && row.t <= to)
  }

  ea(kind: string, from = 0, to = Infinity): Row[] {
    return this.rows.filter((row) => row.source === 'ea' && row.kind === kind && row.t >= from && row.t <= to)
  }

  page(kind: string, from = 0, to = Infinity): Row[] {
    return this.rows.filter((row) => row.source === 'page' && row.kind === kind && row.t >= from && row.t <= to)
  }

  /** What the EA's speech to text returned, with the time it returned it. */
  heard(word: string, from = 0, to = Infinity): Row[] {
    return this.ea('ea-heard', from, to).filter((row) => words(row.text).includes(word.toLowerCase()))
  }

  statuses(from = 0, to = Infinity): string[] {
    return [...new Set(this.samples(from, to).map((row) => String(row.status)))]
  }

  /** The longest stretch, in seconds, in which the EA received none of the caller's audio. */
  longestDeafSecs(from: number, to: number): number {
    const times = [from, ...this.ea('ea-audio', from, to).map((row) => row.t), to]
    return Math.max(...times.slice(1).map((t, i) => (t - (times[i] ?? t)) / 1000))
  }

  /** How much the page's received EA audio energy grew: the EA's voice reaching the caller. */
  voiceReached(from: number, to: number): number {
    const energies = this.samples(from, to)
      .map((row) => row.inEnergy)
      .filter((value): value is number => typeof value === 'number')
    return energies.length < 2 ? 0 : (energies.at(-1) ?? 0) - (energies[0] ?? 0)
  }

  write(checks: Check[], name: string, notes: string[] = []): string {
    const failed = checks.filter((check) => !check.ok)
    const reasons = failed.map((each) => `${each.name} (${each.detail})`).join('; ')
    const outcome = failed.length === 0 ? `PASS ${name}` : `FAIL ${name}: ${reasons}`
    const verdict = notes.length === 0 ? outcome : `${outcome} | ${notes.join('; ')}`
    const lines = this.rows.map((row) =>
      JSON.stringify({ ...row, s: Number(((row.t - (this.rows[0]?.t ?? 0)) / 1000).toFixed(1)) }),
    )
    fs.writeFileSync(path.join(this.dir, 'timeline.jsonl'), `${lines.join('\n')}\n`)
    fs.writeFileSync(path.join(this.dir, 'checks.json'), `${JSON.stringify(checks, null, 2)}\n`)
    fs.writeFileSync(path.join(this.dir, 'verdict.txt'), `${verdict}\n`)
    fs.appendFileSync(path.join(this.dir, '..', 'verdicts.txt'), `${verdict}\n`)
    return verdict
  }
}

export const check = (name: string, ok: boolean, detail: string): Check => ({ name, ok, detail })
