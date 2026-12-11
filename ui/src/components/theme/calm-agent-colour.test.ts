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

/** Every theme in the Calm layout: Calm's own palette, and each mod theme in each scheme. */
const CASES: Case[] = [
  ...[false, true].map((dark) => ({
    label: `calm ${dark ? 'dark' : 'light'}`,
    css: defaultCss,
    state: { theme: DEFAULT_THEME, dark, flavour: null, accent: null, calm: true },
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
        calm: true,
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
  return themeInk((token) => srgbOf(resolve(values, `var(${token})`)), true)
}

/** Every check one colour must pass in one theme, as the failures it finds. */
function failures(ink: ThemeInk, color: string): string[] {
  const derived = deriveAgentColor(color, ink)
  const [stripe, wash] = [rgbOf(derived.stripe), rgbOf(derived.wash)]
  const calm = ink.calm ?? { attention: ink.primary, sidebar: ink.card }
  const marks: [string, Rgb][] = [
    ['background', ink.background],
    ['card', ink.card],
    ['accent', ink.accent],
    ['sidebar', calm.sidebar],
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
      ['attention', calm.attention],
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

describe('agent colours in the Calm layout', () => {
  it('states the ratios it holds every colour to', () => {
    expect([STRIPE_CONTRAST, TINT_TEXT_CONTRAST]).toEqual([3, 4.5])
  })

  it.each(CASES)('$label: marks at 3:1, text on the wash at AA, marks apart from attention', (theme) => {
    const ink = inkOf(theme)
    expect(ink.calm).toBeDefined()
    expect(COLOURS.flatMap((color) => failures(ink, color))).toEqual([])
  })

  it.each(CASES)('$label: an orange agent stays apart from the attention colour', (theme) => {
    const ink = inkOf(theme)
    const attention = ink.calm?.attention ?? ink.primary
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

  it('leaves the classic layout without the Calm surfaces', () => {
    const values = cascade(read('themes/default.css'), {
      theme: DEFAULT_THEME,
      dark: false,
      flavour: null,
      accent: null,
    })
    expect(themeInk((token) => srgbOf(resolve(values, `var(${token})`))).calm).toBeUndefined()
  })
})
