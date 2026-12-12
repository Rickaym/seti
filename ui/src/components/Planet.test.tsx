import { AGENT_COLOR_PRESETS } from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Planet } from '@/components/Planet'
import { glyphName, type GlyphState } from '@/components/glyph-name'
import { PLANET_SHAPES } from '@/components/planet-shape'

const STATES = Object.keys(PLANET_SHAPES) as GlyphState[]
const TEAL = AGENT_COLOR_PRESETS[0].hex

const html = (state: GlyphState, extra: { label?: string | null; color?: string | null } = {}) =>
  renderToStaticMarkup(
    <Planet
      state={state}
      color={extra.color === undefined ? TEAL : extra.color}
      {...(extra.label === undefined ? {} : { label: extra.label })}
    />,
  )

const svgOf = (markup: string) => /<svg[^>]*>(.*)<\/svg>/.exec(markup)?.[1] ?? ''

describe('Planet', () => {
  it('names every state in the words the status reads in, and draws each its own way', () => {
    const shapes = new Map<string, GlyphState[]>()
    for (const state of STATES) {
      const markup = html(state)
      expect(markup).toContain('role="img"')
      expect(markup).toContain(`aria-label="${glyphName(state)}"`)
      expect(markup).toContain(`data-planet="${state}"`)
      shapes.set(svgOf(markup), [...(shapes.get(svgOf(markup)) ?? []), state])
    }
    const shared = [...shapes.values()].filter((states) => states.length > 1)
    expect(shared, 'states that share a shape, told apart by words and fading').toEqual([
      ['blocked', 'asking'],
      ['stopped', 'archived'],
    ])
  })

  it('fills the planet while the agent works or waits on the user, hollows it while it rests', () => {
    for (const state of ['running', 'blocked', 'asking'] as const) {
      expect(svgOf(html(state)), state).not.toContain('planet-tint')
    }
    for (const state of ['idle', 'complete', 'error', 'waiting', 'stopped', 'archived'] as const) {
      expect(svgOf(html(state)), state).toContain('planet-tint')
    }
  })

  it('rings it with an orbit while running, attention while it waits on you, failure on a failure', () => {
    for (const state of STATES) {
      const markup = html(state)
      expect(markup.includes('planet-orbit'), state).toBe(state === 'running')
      expect(markup.includes('stroke-attention'), state).toBe(state === 'blocked' || state === 'asking')
      expect(markup.includes('stroke-destructive'), state).toBe(state === 'error')
    }
  })

  it("takes the agent's colour, and none for an agent without one", () => {
    expect(html('idle')).toContain(`data-agent-color="${TEAL}"`)
    expect(html('idle', { color: null })).not.toContain('data-agent-color')
  })

  it('stays out of the accessibility tree when something beside it names the state', () => {
    const markup = html('blocked', { label: null })
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).not.toContain('role="img"')
    expect(html('blocked', { label: 'Deploy waits on you' })).toContain('aria-label="Deploy waits on you"')
  })
})
