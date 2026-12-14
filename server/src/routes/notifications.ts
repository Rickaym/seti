import {
  awayInput,
  notifyScopeInput,
  notificationFocusInput,
  notificationSettingsInput,
  pushDeviceInput,
  pushDeviceParams,
  testNotificationInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { awayState, setAway } from '../away.js'
import { currentBrowserSession } from '../browser-session.js'
import { refuseAgent } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import {
  changeNotificationSettings,
  noteSeen,
  notificationStatus,
  removePushDevice,
  savePushDevice,
  sendTestNotification,
} from '../notifications.js'
import { changeNotifyScope } from '../notify-scope.js'
import { recordFocus } from '../presence.js'

export const notificationRoutes = new Hono()
  .get('/', async (c) => ok(c, await notificationStatus()))
  .put('/settings', validJson(notificationSettingsInput), async (c) => {
    const input = c.req.valid('json')
    const change = Object.fromEntries(Object.entries(input).filter(([, on]) => on !== undefined))
    return ok(c, await changeNotificationSettings(change))
  })
  .put('/devices/:device_id', valid('param', pushDeviceParams), validJson(pushDeviceInput), async (c) =>
    ok(c, await savePushDevice(c.req.valid('param').device_id, c.req.valid('json'), currentBrowserSession())),
  )
  .delete('/devices/:device_id', valid('param', pushDeviceParams), async (c) => {
    await removePushDevice(c.req.valid('param').device_id)
    return c.body(null, 204)
  })
  .put('/devices/:device_id/scope', valid('param', pushDeviceParams), validJson(notifyScopeInput), async (c) =>
    ok(c, await changeNotifyScope(c.req.valid('param').device_id, c.req.valid('json'))),
  )
  .put('/focus', validJson(notificationFocusInput), (c) => {
    const report = c.req.valid('json')
    recordFocus(report)
    if (report.active || report.agents.length > 0) {
      noteSeen(report.device_id)
    }
    return c.body(null, 204)
  })
  .get('/away', async (c) => {
    refuseAgent("read the user's Away settings")
    return ok(c, await awayState())
  })
  .put('/away', validJson(awayInput), async (c) => ok(c, await setAway(c.req.valid('json'))))
  .post('/test', validJson(testNotificationInput), async (c) =>
    ok(c, await sendTestNotification(c.req.valid('json').device_id)),
  )
