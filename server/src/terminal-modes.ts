const code = (char: string) => char.charCodeAt(0)

const ESC = 0x1b
const BEL = 0x07
const CAN = 0x18
const SUB = 0x1a
const DIGIT_0 = code('0')
const DIGIT_9 = code('9')
const COLON = code(':')
const SEMICOLON = code(';')
const QUESTION = code('?')
const BANG = code('!')
const SET = code('h')
const RESET = code('l')
const SOFT_RESET = code('p')
/** Bytes after ESC that open a string (OSC, DCS, SOS, PM, APC), which ends at BEL or ST. */
const STRING_STARTS = new Set([']', 'P', 'X', '^', '_'].map(code))

/** Where the scanner is in the output: plain text, after ESC, in a sequence, or in a string. */
const GROUND = 0
const ESCAPE = 1
const ESCAPE_TAIL = 2
const CSI = 3
const STRING = 4
type ScanState = typeof GROUND | typeof ESCAPE | typeof ESCAPE_TAIL | typeof CSI | typeof STRING

/** Parameters one sequence may carry, as xterm.js allows; more are dropped. */
const MAX_PARAMS = 32
const MAX_VALUE = 99_999

/** Private modes off by default that a restore sets, in this order. */
const FLAGS = [1, 1004, 1007, 2004] as const
/** Private modes on by default (autowrap, cursor shown) that a restore resets. */
const ON_BY_DEFAULT = [7, 25] as const
/** Modes a soft reset (DECSTR) puts back, as xterm.js does; it leaves mouse and screen alone. */
const SOFT_RESET_MODES = [1, 7, 25, 1004, 2004] as const
const MOUSE_PROTOCOLS: ReadonlySet<number> = new Set([9, 1000, 1002, 1003])
const MOUSE_ENCODINGS: ReadonlySet<number> = new Set([1005, 1006, 1015, 1016])
const ALT_SCREENS: ReadonlySet<number> = new Set([47, 1047, 1049])
const TRACKED: ReadonlySet<number> = new Set([...FLAGS, ...ON_BY_DEFAULT])
const KEYPAD_MODE = 66

const decset = (modes: readonly number[], final: 'h' | 'l') =>
  modes.length === 0 ? '' : `\x1b[?${modes.join(';')}${final}`

/**
 * The terminal modes a program set, read from its output as it passes: mouse tracking and its
 * encoding, the alternate screen, cursor keys and keypad, focus reports, bracketed paste,
 * autowrap and the cursor. Its memory is fixed: it keeps no bytes, only the sequence it is in.
 */
export class TerminalModes {
  /** Tracked modes that differ from their default. */
  private readonly changed = new Set<number>()
  private mouse = 0
  /** Mouse encodings set and not reset, oldest first, so a replay picks the one a terminal took. */
  private encodings: number[] = []
  private alt = 0
  private keypad = false

  private state: ScanState = GROUND
  private readonly params = new Uint32Array(MAX_PARAMS)
  private count = 0
  private value = 0
  private fresh = true
  private marker = 0
  private intermediate = 0
  private broken = false

  /** Reads the next stretch of output; a sequence split across stretches carries over. */
  feed(bytes: Uint8Array): void {
    let at = 0
    while (at < bytes.length) {
      if (this.state === GROUND) {
        const next = bytes.indexOf(ESC, at)
        if (next === -1) {
          return
        }
        this.state = ESCAPE
        at = next + 1
      } else {
        this.step(bytes[at] ?? 0)
        at += 1
      }
    }
  }

  /** Reads on from `start` until a sequence in progress ends, and returns where text resumes. */
  settle(bytes: Uint8Array, start: number): number {
    let at = start
    while (this.state !== GROUND && at < bytes.length) {
      this.step(bytes[at] ?? 0)
      at += 1
    }
    return at
  }

  /** Sequences that put a terminal fresh from a reset into these modes. */
  restore(): string {
    const screen = decset(this.alt === 0 ? [] : [this.alt], 'h')
    const mouse = this.mouse === 0 ? [] : [this.mouse]
    const set = decset([...FLAGS.filter((mode) => this.changed.has(mode)), ...mouse, ...this.encodings], 'h')
    const reset = decset(
      ON_BY_DEFAULT.filter((mode) => this.changed.has(mode)),
      'l',
    )
    return `${screen}${set}${reset}${this.keypad ? '\x1b=' : ''}`
  }

  private step(byte: number): void {
    if (this.state === ESCAPE) {
      this.escape(byte)
    } else if (this.state === ESCAPE_TAIL) {
      this.escapeTail(byte)
    } else if (this.state === CSI) {
      this.csi(byte)
    } else if (byte === BEL || byte === CAN || byte === SUB) {
      this.state = GROUND
    } else if (byte === ESC) {
      this.state = ESCAPE
    }
  }

  private escape(byte: number): void {
    if (byte === code('[')) {
      this.startCsi()
      return
    }
    if (byte === ESC) {
      return
    }
    if (STRING_STARTS.has(byte)) {
      this.state = STRING
      return
    }
    if (byte === code('c')) {
      this.resetAll()
    } else if (byte === code('=') || byte === code('>')) {
      this.keypad = byte === code('=')
    }
    this.state = byte >= 0x20 && byte <= 0x2f ? ESCAPE_TAIL : GROUND
  }

  private escapeTail(byte: number): void {
    if (byte === ESC) {
      this.state = ESCAPE
    } else if ((byte >= 0x30 && byte <= 0x7e) || byte === CAN || byte === SUB) {
      this.state = GROUND
    }
  }

  private startCsi(): void {
    this.state = CSI
    this.count = 0
    this.value = 0
    this.fresh = true
    this.marker = 0
    this.intermediate = 0
    this.broken = false
  }

  private csi(byte: number): void {
    const first = this.fresh
    this.fresh = false
    if (byte >= DIGIT_0 && byte <= QUESTION) {
      this.parameter(byte, first)
    } else if (byte >= 0x20 && byte <= 0x2f) {
      this.broken ||= this.intermediate !== 0
      this.intermediate = byte
    } else if (byte >= 0x40 && byte <= 0x7e) {
      this.state = GROUND
      this.push()
      if (!this.broken) {
        this.dispatch(byte)
      }
    } else if (byte === ESC) {
      this.state = ESCAPE
    } else if (byte === CAN || byte === SUB) {
      this.state = GROUND
    }
  }

  /** A digit, separator or marker; any of them after an intermediate spoils the sequence. */
  private parameter(byte: number, first: boolean): void {
    this.broken ||= this.intermediate !== 0
    if (byte <= DIGIT_9) {
      this.value = Math.min(this.value * 10 + byte - DIGIT_0, MAX_VALUE)
    } else if (byte === SEMICOLON) {
      this.push()
    } else if (first && byte !== COLON) {
      this.marker = byte
    } else {
      this.broken = true
    }
  }

  private push(): void {
    if (this.count < MAX_PARAMS) {
      this.params[this.count] = this.value
      this.count += 1
    }
    this.value = 0
  }

  private dispatch(final: number): void {
    if (this.marker === QUESTION && this.intermediate === 0 && (final === SET || final === RESET)) {
      for (const mode of this.params.subarray(0, this.count)) {
        this.setMode(mode, final === SET)
      }
    } else if (this.marker === 0 && this.intermediate === BANG && final === SOFT_RESET) {
      for (const mode of SOFT_RESET_MODES) {
        this.changed.delete(mode)
      }
      this.keypad = false
    }
  }

  private setMode(mode: number, on: boolean): void {
    if (MOUSE_PROTOCOLS.has(mode)) {
      this.mouse = on ? mode : 0
    } else if (MOUSE_ENCODINGS.has(mode)) {
      this.encodings = [...this.encodings.filter((encoding) => encoding !== mode), ...(on ? [mode] : [])]
    } else if (ALT_SCREENS.has(mode)) {
      this.alt = on ? mode : 0
    } else if (mode === KEYPAD_MODE) {
      this.keypad = on
    } else if (TRACKED.has(mode)) {
      if (on === ON_BY_DEFAULT.some((value) => value === mode)) {
        this.changed.delete(mode)
      } else {
        this.changed.add(mode)
      }
    }
  }

  private resetAll(): void {
    this.changed.clear()
    this.mouse = 0
    this.encodings = []
    this.alt = 0
    this.keypad = false
  }
}
