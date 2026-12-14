import { describe, expect, it } from 'vitest'
import { Scrollback } from './terminal-io.js'
import { TerminalModes } from './terminal-modes.js'

const ESC = '\x1b'

/** The restore a tracker gives after reading `output`, fed in pieces of `piece` bytes. */
function restoreAfter(output: string, piece = Infinity): string {
  const modes = new TerminalModes()
  const bytes = Buffer.from(output, 'utf8')
  const step = Math.min(piece, Math.max(bytes.length, 1))
  for (let at = 0; at < bytes.length; at += step) {
    modes.feed(bytes.subarray(at, at + step))
  }
  return modes.restore()
}

describe('TerminalModes', () => {
  it('sets nothing for a terminal in its default modes', () => {
    expect(restoreAfter('plain text\r\n')).toBe('')
  })

  it('reads several modes from one sequence and restores them in one', () => {
    expect(restoreAfter(`${ESC}[?1000;1006h${ESC}[?2004h`)).toBe(`${ESC}[?2004;1000;1006h`)
    expect(restoreAfter(`${ESC}[?1;1004;1007h`)).toBe(`${ESC}[?1;1004;1007h`)
  })

  it('reads a sequence split anywhere across chunks', () => {
    const output = `ls${ESC}[?1049h${ESC}[?1;2004h${ESC}[?1002;1006h${ESC}[?25l${ESC}=more`
    const whole = restoreAfter(output)
    expect(whole).toBe(`${ESC}[?1049h${ESC}[?1;2004;1002;1006h${ESC}[?25l${ESC}=`)
    for (const piece of [1, 2, 3, 5, 7]) {
      expect(restoreAfter(output, piece)).toBe(whole)
    }
  })

  it('follows resets of single modes', () => {
    expect(restoreAfter(`${ESC}[?1000;1006;2004h${ESC}[?2004l${ESC}[?1000l`)).toBe(`${ESC}[?1006h`)
    expect(restoreAfter(`${ESC}[?1049h${ESC}[?1049l`)).toBe('')
    expect(restoreAfter(`${ESC}[?25l${ESC}[?7l${ESC}[?25h`)).toBe(`${ESC}[?7l`)
    expect(restoreAfter(`${ESC}=${ESC}>`)).toBe('')
    expect(restoreAfter(`${ESC}[?66h`)).toBe(`${ESC}=`)
  })

  it('keeps one mouse protocol, the last one set', () => {
    expect(restoreAfter(`${ESC}[?1000h${ESC}[?1002h`)).toBe(`${ESC}[?1002h`)
    expect(restoreAfter(`${ESC}[?1003h${ESC}[?9h`)).toBe(`${ESC}[?9h`)
    expect(restoreAfter(`${ESC}[?1002h${ESC}[?1000l`)).toBe('')
  })

  it('replays mouse encodings in the order they were set, so a terminal ends on the same one', () => {
    expect(restoreAfter(`${ESC}[?1006;1015h`)).toBe(`${ESC}[?1006;1015h`)
    expect(restoreAfter(`${ESC}[?1015h${ESC}[?1006h${ESC}[?1015h`)).toBe(`${ESC}[?1006;1015h`)
    expect(restoreAfter(`${ESC}[?1006;1015h${ESC}[?1015l`)).toBe(`${ESC}[?1006h`)
  })

  it('puts everything back on a full reset (RIS)', () => {
    expect(restoreAfter(`${ESC}[?1049;1000;1006;2004;1h${ESC}[?25l${ESC}=${ESC}c`)).toBe('')
  })

  it('puts back cursor keys, keypad, focus, paste, wrap and cursor on a soft reset, not the mouse', () => {
    const before = `${ESC}[?1049;1000;1006;2004;1;1004h${ESC}[?25;7l${ESC}=`
    expect(restoreAfter(`${before}${ESC}[!p`)).toBe(`${ESC}[?1049h${ESC}[?1000;1006h`)
  })

  it('ignores modes it does not track and sequences that only look like a mode change', () => {
    expect(restoreAfter(`${ESC}[?12;2026;9999h${ESC}[4h${ESC}[20h`)).toBe('')
    expect(restoreAfter(`${ESC}[?1000$p${ESC}[>1000h${ESC}[?1000:1h${ESC}[?1000 h`)).toBe('')
    expect(restoreAfter(`${ESC}[1000h${ESC}[!1000h`)).toBe('')
  })

  it('skips strings (OSC, DCS, APC) up to BEL or ST, and a sequence cut off by CAN or ESC', () => {
    expect(restoreAfter(`${ESC}]0;[?1000h\x07${ESC}P[?1049h${ESC}\\${ESC}_[?2004h${ESC}\\`)).toBe('')
    expect(restoreAfter(`${ESC}]0;title\x07${ESC}[?2004h`)).toBe(`${ESC}[?2004h`)
    expect(restoreAfter(`${ESC}[?10\x1800h${ESC}[?10${ESC}[?2004h`)).toBe(`${ESC}[?2004h`)
    expect(restoreAfter(`${ESC}(B${ESC}[?1h`)).toBe(`${ESC}[?1h`)
  })

  it('holds a fixed amount however long a partial sequence runs', () => {
    const modes = new TerminalModes()
    modes.feed(Buffer.from(`${ESC}[?`))
    const params = Buffer.from('1;'.repeat(64 * 1024))
    for (let round = 0; round < 32; round += 1) {
      modes.feed(params)
    }
    modes.feed(Buffer.from(`9${'9'.repeat(10_000)};1000h${ESC}[?2004h`))
    expect(modes.restore()).toBe(`${ESC}[?1;2004h`)
  })

  it('finds a mode set at the end of a large flood of output', () => {
    const modes = new TerminalModes()
    const line = Buffer.from(`${ESC}[1;32mok${ESC}[0m ${'x'.repeat(100)} \u00e9\r\n`)
    const flood = Buffer.concat(Array.from({ length: 64 * 1024 }, () => line))
    modes.feed(flood)
    modes.feed(Buffer.from(`${ESC}[?1000;1006h`))
    expect(flood.length).toBeGreaterThan(7 * 1024 * 1024)
    expect(modes.restore()).toBe(`${ESC}[?1000;1006h`)
  })
})

describe('Scrollback modes', () => {
  /** A tracker that read all of `output`, as a browser attached from the start would be. */
  const live = (output: Buffer[]) => {
    const modes = new TerminalModes()
    for (const chunk of output) {
      modes.feed(chunk)
    }
    return modes.restore()
  }

  /** What a fresh terminal ends in after it writes the kept output's modes, then the output. */
  const replayed = (scrollback: Scrollback) => {
    const { modes, bytes } = scrollback.kept()
    const fresh = new TerminalModes()
    fresh.feed(Buffer.from(modes))
    fresh.feed(bytes)
    return fresh.restore()
  }

  it('restores the modes a program set before the kept output began', () => {
    const scrollback = new Scrollback(64)
    const lines = Array.from({ length: 5 }, () => `${'y'.repeat(30)}\n`)
    const chunks = [`${ESC}[?1049h${ESC}[?1000;1006h${ESC}[?2004h\n`, ...lines].map((text) => Buffer.from(text))
    for (const chunk of chunks) {
      scrollback.add(chunk)
    }
    const kept = scrollback.kept()
    expect(kept.from).toBeGreaterThan(0)
    expect(kept.bytes.length).toBeGreaterThan(0)
    expect(kept.bytes.toString()).not.toContain(`${ESC}[?`)
    expect(kept.modes).toBe(`${ESC}[?1049h${ESC}[?2004;1000;1006h`)
    expect(replayed(scrollback)).toBe(live(chunks))
  })

  it('leaves a switch the kept output still holds to the output, so the replay draws it in place', () => {
    const scrollback = new Scrollback(64)
    const chunks = [`${'a'.repeat(80)}\n`, `${ESC}[?1049h${ESC}[?1000h\n`, `screen\n`].map((text) => Buffer.from(text))
    for (const chunk of chunks) {
      scrollback.add(chunk)
    }
    const kept = scrollback.kept()
    expect(kept.modes).toBe('')
    expect(kept.bytes.toString()).toContain(`${ESC}[?1049h`)
    expect(replayed(scrollback)).toBe(live(chunks))
  })

  it('starts the kept output after a sequence the cut fell inside', () => {
    const scrollback = new Scrollback(16)
    scrollback.add(Buffer.from(`${'a'.repeat(30)}${ESC}[?1000;1006h${'b'.repeat(10)}`))
    const kept = scrollback.kept()
    expect(kept.bytes.toString()).toBe('b'.repeat(10))
    expect(kept.modes).toBe(`${ESC}[?1000;1006h`)
  })

  it('replays into the same modes as a terminal that saw everything, wherever the cut falls', () => {
    const sequences = ['?1049h', '?1049l', '?1000;1006h', '?1000l', '?2004h', '?2004l', '?1h', '?25l', '?25h', '!p']
    const chunks: Buffer[] = []
    for (let index = 0; index < 400; index += 1) {
      const sequence = sequences[(index * 7) % sequences.length] ?? ''
      const keypad = index % 5 === 0 ? `${ESC}=` : ''
      const text = `line ${String(index)} ${ESC}[${sequence}${keypad}\n`
      chunks.push(Buffer.from(text))
    }
    for (const cap of [32, 100, 333, 1024]) {
      const scrollback = new Scrollback(cap)
      chunks.forEach((chunk, index) => {
        scrollback.add(chunk)
        if (index % 37 === 0) {
          expect(replayed(scrollback)).toBe(live(chunks.slice(0, index + 1)))
        }
      })
      expect(replayed(scrollback)).toBe(live(chunks))
    }
  })
})
