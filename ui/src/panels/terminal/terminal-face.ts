import { toast } from '@/lib/toast'

/** A programming font Seti serves itself; its files download only once a terminal uses it. */
export interface BundledFont {
  id: string
  name: string
  family: string
}

const DEFAULT_FONT: BundledFont = { id: 'jetbrains-mono', name: 'JetBrains Mono', family: 'JetBrains Mono Variable' }

export const TERMINAL_FONTS: readonly BundledFont[] = [
  DEFAULT_FONT,
  { id: 'fira-code', name: 'Fira Code', family: 'Fira Code Variable' },
  { id: 'cascadia-code', name: 'Cascadia Code', family: 'Cascadia Code Variable' },
  { id: 'ibm-plex-mono', name: 'IBM Plex Mono', family: 'IBM Plex Mono' },
  { id: 'source-code-pro', name: 'Source Code Pro', family: 'Source Code Pro Variable' },
]

/** The terminal's font: one Seti serves, or a family installed on this device. */
export type TerminalFace = { kind: 'bundled'; font: BundledFont } | { kind: 'installed'; family: string }

export const DEFAULT_FACE: TerminalFace = { kind: 'bundled', font: DEFAULT_FONT }

const KEY = 'seti.terminal.font'
const INSTALLED = 'installed:'
const FAMILY_MAX = 100

/** Emoji, then Nerd Font icons, then the platform's, for what the chosen font lacks. */
const FALLBACKS = "'Seti Emoji', 'Seti Symbols', monospace"

/** A family name as a quoted CSS string. */
export const quoted = (family: string) => `"${family.replace(/["\\]/g, '\\$&')}"`

/** A typed family name, trimmed, or null when it is empty, too long or holds control characters. */
export function familyName(typed: string): string | null {
  const family = typed.trim()
  // eslint-disable-next-line no-control-regex -- control characters are what this refuses
  return family === '' || family.length > FAMILY_MAX || /[\u0000-\u001f\u007f]/u.test(family) ? null : family
}

export function parseFace(value: string | null): TerminalFace {
  if (value?.startsWith(INSTALLED) === true) {
    const family = familyName(value.slice(INSTALLED.length))
    return family === null ? DEFAULT_FACE : { kind: 'installed', family }
  }
  const font = TERMINAL_FONTS.find((each) => each.id === value)
  return font === undefined ? DEFAULT_FACE : { kind: 'bundled', font }
}

export const faceKey = (face: TerminalFace) => (face.kind === 'bundled' ? face.font.id : `${INSTALLED}${face.family}`)

/** The font-family a terminal draws with; null for the default, which follows the page's mono. */
export function faceStack(face: TerminalFace): string | null {
  if (face.kind === 'bundled' && face.font.id === DEFAULT_FONT.id) {
    return null
  }
  return `${quoted(face.kind === 'bundled' ? face.font.family : face.family)}, ${FALLBACKS}`
}

type Measure = (font: string, text: string) => number

/** Text whose width differs between most fonts, and two strings a monospaced font draws alike. */
const PROBE = 'mmmmmmmmmmlliWW0O@'
const NARROW = 'iiiiiiiiii'
const WIDE = 'WWWWWWWWWW'

/**
 * Whether a family is installed and monospaced, from rendered widths: a family that is missing
 * draws as its fallback, so it matches both a monospace and a serif fallback alone.
 */
export function checkInstalled(family: string, measure: Measure): 'missing' | 'proportional' | 'ok' {
  const font = (generic: string) => `32px ${quoted(family)}, ${generic}`
  const differs = (generic: string) => measure(font(generic), PROBE) !== measure(`32px ${generic}`, PROBE)
  if (!differs('monospace') && !differs('serif')) {
    return 'missing'
  }
  const narrow = measure(font('monospace'), NARROW)
  return Math.abs(narrow - measure(font('monospace'), WIDE)) > narrow * 0.01 ? 'proportional' : 'ok'
}

/** Widths as this page's canvas draws them. */
export function canvasMeasure(): Measure {
  const context = document.createElement('canvas').getContext('2d')
  return (font, text) => {
    if (context === null) {
      return 0
    }
    context.font = font
    return context.measureText(text).width
  }
}

function stored(): TerminalFace {
  try {
    return parseFace(localStorage.getItem(KEY))
  } catch {
    return DEFAULT_FACE
  }
}

const listeners = new Set<() => void>()
let current: TerminalFace | null = null

/** This device's terminal font, shared by every terminal on the page and kept per device. */
export const terminalFace = {
  get: (): TerminalFace => {
    current ??= stored()
    return current
  },
  set: (next: TerminalFace): void => {
    if (faceKey(next) === faceKey(terminalFace.get())) {
      return
    }
    current = next
    try {
      localStorage.setItem(KEY, faceKey(next))
    } catch {
      // Storage can be blocked; the font then lasts until the page reloads.
    }
    for (const listener of listeners) {
      listener()
    }
  },
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

const loads = new Map<string, Promise<void>>()

/**
 * Downloads the chosen font Seti serves, once per page; when it fails the terminal goes back
 * to the default and says so once.
 */
export async function loadFace(face: TerminalFace, size: number): Promise<void> {
  if (face.kind !== 'bundled' || faceStack(face) === null) {
    return
  }
  const key = faceKey(face)
  const fail = () => {
    loads.delete(key)
    if (faceKey(terminalFace.get()) === key) {
      terminalFace.set(DEFAULT_FACE)
    }
    toast.error(`${face.font.name} did not load`, {
      id: `terminal-font-${key}`,
      description: `The terminal uses ${DEFAULT_FONT.name} instead.`,
    })
  }
  let loading = loads.get(key)
  if (loading === undefined) {
    loading = document.fonts.load(`${String(size)}px ${quoted(face.font.family)}`).then((faces) => {
      if (faces.length === 0) {
        fail()
      }
    }, fail)
    loads.set(key, loading)
  }
  await loading
}
