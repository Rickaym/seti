import type { AnalyticsSettingsPage } from '@seti/shared'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { placeOf } from '@/lib/usage-events'
import type { SettingsPageKey } from '@/panels/settings/pages'

describe('placeOf', () => {
  it('names a place by section and settings page, never by an id or a detail', () => {
    expect(placeOf({ section: 'agents', id: 'a1b2c3', detail: null })).toEqual({ screen: 'agent', settings_page: null })
    expect(placeOf({ section: 'agents', id: null, detail: null })).toEqual({ screen: 'agents', settings_page: null })
    expect(placeOf({ section: 'settings', id: 'credentials', detail: 'private-set' })).toEqual({
      screen: 'settings',
      settings_page: 'credentials',
    })
    expect(placeOf({ section: 'settings', id: null, detail: null })).toEqual({
      screen: 'settings',
      settings_page: 'general',
    })
  })

  it('folds every mod section and mod settings page into mod', () => {
    expect(placeOf({ section: 'weather.band', id: 'x', detail: null })).toEqual({ screen: 'mod', settings_page: null })
    expect(placeOf({ section: 'settings', id: 'someones-mod', detail: null })).toEqual({
      screen: 'settings',
      settings_page: 'mod',
    })
    expect(placeOf({ section: 'ea', id: null, detail: null })).toEqual({ screen: 'ea', settings_page: null })
  })

  it('knows every settings page Seti has by its own name', () => {
    expectTypeOf<SettingsPageKey>().toExtend<AnalyticsSettingsPage>()
  })
})
