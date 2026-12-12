import { readFileSync } from 'node:fs'
import path from 'node:path'
import { AGENT_COLOR_PRESETS, contrast, DEFAULT_THEME, hexOf, labDistance, oklch, rgbOf, type Rgb } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import {
  deriveAgentColor,
  NEUTRAL_CHROMA,
  STATUS_DISTANCE,
  STRIPE_CONTRAST,
  themeInk,
  TINT_TEXT_CONTRAST,
  type ThemeInk,
} from '@/lib/agent-color'
import { themeModFiles } from '@/mods/theme-mod-files'
import { cascade, fromOklch, resolve, srgbOf, type ThemeState } from './theme-cascade'

const read = (file: string) => readFileSync(path.join(import.meta.dirname, file), 'utf8')
const defaultCss = `${read('themes/default.css')}\n${read('themes/calm.css')}`

interface Case {
  label: string
  css: string
  state: ThemeState
}

/** Every theme: Seti's own palette, and each mod theme in each scheme. */
const CASES: Case[] = [
  ...[false, true].map((dark) => ({
    label: `calm ${dark ? 'dark' : 'light'}`,
    css: defaultCss,
    state: { theme: DEFAULT_THEME, dark, flavour: null, accent: null },
  })),
  ...themeModFiles().flatMap(({ definition, css }) =>
    definition.schemes.map((scheme) => ({
      label: `${definition.id} ${scheme}`,
      css,
      state: {
        theme: definition.id,
        dark: scheme === 'dark',
        flavour: definition.flavours?.fallback ?? null,
        accent: definition.accents?.fallback ?? null,
      },
    })),
  ),
]

/** The presets, a sweep round the wheel, and the lightest, darkest and grey inputs. */
const COLOURS = [
  ...AGENT_COLOR_PRESETS.map((preset) => preset.hex),
  ...Array.from({ length: 12 }, (_, i) => hexOf(fromOklch(0.62, 0.16, i * 30))),
  ...[
    [0, 0, 0],
    [0.5, 0.5, 0.5],
    [1, 1, 1],
  ].map(([l = 0, c = 0, h = 0]) => hexOf(fromOklch(l, c, h))),
  hexOf(fromOklch(0.97, 0.07, 100)),
  hexOf(fromOklch(0.35, 0.14, 265)),
  hexOf(fromOklch(0.72, 0.19, 50)),
]

const preset = (name: string) => AGENT_COLOR_PRESETS.find((entry) => entry.name === name)?.hex ?? ''

const inkOf = ({ css, state }: Case): ThemeInk => {
  const values = cascade(css, state)
  return themeInk((token) => srgbOf(resolve(values, `var(${token})`)))
}

/** Every check one colour must pass in one theme, as the failures it finds. */
function failures(ink: ThemeInk, color: string): string[] {
  const derived = deriveAgentColor(color, ink)
  const [stripe, wash] = [rgbOf(derived.stripe), rgbOf(derived.wash)]
  const marks: [string, Rgb][] = [
    ['background', ink.background],
    ['card', ink.card],
    ['accent', ink.accent],
    ['sidebar', ink.sidebar],
    ['wash', wash],
  ]
  const checks = [
    ...marks.map(([name, surface]) => ({
      what: `mark on ${name}`,
      value: contrast(stripe, surface),
      need: STRIPE_CONTRAST,
    })),
    ...(['foreground', 'mutedForeground', 'primary'] as const).map((name) => ({
      what: `${name} on wash`,
      value: contrast(ink[name], wash),
      need: TINT_TEXT_CONTRAST,
    })),
    ...[
      ['attention', ink.attention],
      ['destructive', ink.destructive],
    ].map(([name, status]) => ({
      what: `mark apart from ${String(name)}`,
      value: labDistance(stripe, status as Rgb),
      need: STATUS_DISTANCE,
    })),
  ]
  if (oklch(rgbOf(color)).c < NEUTRAL_CHROMA) {
    checks.push({ what: 'neutral wash', value: -oklch(wash).c, need: -0.005 })
  }
  return checks
    .filter(({ value, need }) => value < need)
    .map(({ what, value }) => `${color} ${what} ${value.toFixed(2)}`)
}

describe('agent colours on every surface', () => {
  it('states the ratios it holds every colour to', () => {
    expect([STRIPE_CONTRAST, TINT_TEXT_CONTRAST]).toEqual([3, 4.5])
  })

  it.each(CASES)('$label: marks at 3:1, text on the wash at AA, marks apart from attention', (theme) => {
    const ink = inkOf(theme)
    expect(COLOURS.flatMap((color) => failures(ink, color))).toEqual([])
  })

  it.each(CASES)('$label: an orange agent stays apart from the attention colour', (theme) => {
    const ink = inkOf(theme)
    const { attention } = ink
    const orange = preset('orange')
    expect(labDistance(rgbOf(deriveAgentColor(orange, ink).stripe), attention)).toBeGreaterThanOrEqual(STATUS_DISTANCE)
  })

  it('gives two agents of different colours different marks and washes', () => {
    const [ink] = CASES.map(inkOf)
    const [a, b] = [preset('teal'), preset('pink')].map((color) =>
      ink === undefined ? null : deriveAgentColor(color, ink),
    )
    expect(a?.stripe).not.toBe(b?.stripe)
    expect(a?.wash).not.toBe(b?.wash)
  })
})

/** The share of the agent's mark App.css mixes into the page for the top of its chat. */
const ROOM_SHARE = (() => {
  const css = readFileSync(path.join(import.meta.dirname, '../../App.css'), 'utf8')
  const match = /--agent-room: color-mix\(in oklab, var\(--agent-stripe\) (\d+)%, var\(--background\)\)/.exec(css)
  return match === null ? Number.NaN : Number(match[1]) / 100
})()

const labOf = (rgb: Rgb) => {
  const { l, c, h } = oklch(rgb)
  const angle = (h * Math.PI) / 180
  return [l, c * Math.cos(angle), c * Math.sin(angle)] as const
}

/** CSS `color-mix(in oklab, a share, b)`. */
function mixed(a: Rgb, share: number, b: Rgb): Rgb {
  const [x, y] = [labOf(a), labOf(b)]
  const [l = 0, p = 0, q = 0] = x.map((value, i) => value * share + (y[i] ?? 0) * (1 - share))
  return fromOklch(l, Math.hypot(p, q), ((Math.atan2(q, p) * 180) / Math.PI + 360) % 360)
}

describe("an agent's room", () => {
  it('washes the top of its chat faintly', () => {
    expect(ROOM_SHARE).toBeGreaterThanOrEqual(0.06)
    expect(ROOM_SHARE).toBeLessThanOrEqual(0.1)
  })

  it.each(CASES)('$label: text under the room keeps AA, the icon on Send 3:1', (theme) => {
    const ink = inkOf(theme)
    const misses = COLOURS.flatMap((color) => {
      const derived = deriveAgentColor(color, ink)
      const room = mixed(rgbOf(derived.stripe), ROOM_SHARE, ink.background)
      return [
        ...(['foreground', 'mutedForeground'] as const).map((name) => ({
          what: `${name} under the room`,
          value: contrast(ink[name], room),
          need: TINT_TEXT_CONTRAST,
        })),
        { what: 'icon on Send', value: contrast(rgbOf(derived.ink), rgbOf(derived.stripe)), need: STRIPE_CONTRAST },
      ]
        .filter(({ value, need }) => value < need)
        .map(({ what, value }) => `${color} ${what} ${value.toFixed(2)}`)
    })
    expect(misses).toEqual([])
  })
})
