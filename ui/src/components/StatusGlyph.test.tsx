import type { TaskDisplayStatus } from '@seti/shared'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StatusGlyph } from '@/components/StatusGlyph'
import { glyphName } from '@/components/glyph-name'

const STATES: readonly TaskDisplayStatus[] = [
  'blocked',
  'asking',
  'running',
  'idle',
  'complete',
  'error',
  'interrupted',
  'stopped',
  'waiting',
]

const html = (state: TaskDisplayStatus, extra: { label?: string | null; size?: 'row' | 'header' | 'count' } = {}) =>
  renderToStaticMarkup(<StatusGlyph state={state} {...extra} />)

describe('StatusGlyph', () => {
  it('draws a shape for every state, named by the words the status reads in', () => {
    const shapes = new Set<string>()
    for (const state of STATES) {
      const markup = html(state)
      expect(markup).toContain('role="img"')
      expect(markup).toContain(`aria-label="${glyphName(state)}"`)
      expect(markup).toContain(`data-glyph="${state}"`)
      shapes.add(/<svg[^>]*>(.*)<\/svg>/.exec(markup)?.[1] ?? '')
    }
    expect(glyphName('blocked')).toBe('waits on you')
    expect(glyphName('archived')).toBe('archived')
    expect(shapes.size).toBe(STATES.length)
  })

  it('spends attention only on needs-you shapes and the failure colour only on a failure', () => {
    for (const state of STATES) {
      const markup = html(state)
      expect(markup.includes('text-attention'), state).toBe(state === 'blocked' || state === 'asking')
      expect(markup.includes('text-destructive'), state).toBe(state === 'error')
    }
    expect(html('running')).toContain('text-running')
    expect(html('complete')).toContain('text-muted-foreground')
  })

  it('rings the running dot except beside a count, and softens every square', () => {
    expect(html('running')).toContain('glyph-ring')
    expect(html('running', { size: 'count' })).not.toContain('glyph-ring')
    for (const state of ['idle', 'complete', 'error', 'interrupted', 'stopped'] as const) {
      expect(html(state)).toMatch(/rx="2(\.4)?"/)
    }
  })

  it('stays out of the accessibility tree when the text beside it names the state', () => {
    const markup = html('blocked', { label: null })
    expect(markup).toContain('aria-hidden="true"')
    expect(markup).not.toContain('role="img"')
    expect(html('blocked', { label: 'Deploy waits on you' })).toContain('aria-label="Deploy waits on you"')
  })
})
