import { describe, expect, it } from 'vitest'
import { targetOf } from './palette-usage'
import { PLACE_GROUPS } from './places'

describe('targetOf', () => {
  it('names a pick by its kind of place or group of command, never its title or id', () => {
    expect(targetOf({ id: 'agent:a1b2c3', group: PLACE_GROUPS.agent })).toBe('agent')
    expect(targetOf({ id: 'settings:sharing', group: PLACE_GROUPS.settings })).toBe('settings')
    expect(targetOf({ id: 'cmd:agent.stop', group: 'Current agent' })).toBe('current_agent')
    expect(targetOf({ id: 'cmd:settings.theme', group: 'Settings' })).toBe('settings_command')
  })

  it('reports nothing for a group it does not know', () => {
    expect(targetOf({ id: 'cmd:mod.private.thing', group: 'Something new' })).toBeNull()
  })
})
