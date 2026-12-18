import { describe, expect, it } from 'vitest'
import { now, sql } from '../db.js'
import { analyticsSettings } from './analytics.js'

describe('the analytics switch', () => {
  it('keeps the first turn-on on an install that never read the switch', async () => {
    await sql`DELETE FROM analytics_settings`
    await analyticsSettings.setRecording(true, now())
    expect((await analyticsSettings.get(now())).recording).toBe(true)
  })

  it('keeps its random ids when it changes again', async () => {
    const first = await analyticsSettings.get(now())
    await analyticsSettings.setRecording(false, now())
    expect(await analyticsSettings.get(now())).toMatchObject({
      recording: false,
      install_id: first.install_id,
      user_id: first.user_id,
    })
  })
})
