import {
  DEVICE_CALL_HANGUP_PATH,
  DEVICE_CALL_PATH,
  DEVICE_CALL_RELEASE_PATH,
  WIDGET_SUMMARY_PATH,
  type DeviceScope,
} from '@seti/shared'
import type { Context } from 'hono'
import { currentRequestSource } from './access.js'

/** The routes each device scope reaches; a device reaches nothing else. */
const DEVICE_ROUTES: Record<DeviceScope, readonly string[]> = {
  widget: [`GET ${WIDGET_SUMMARY_PATH}`],
  call: [`GET ${DEVICE_CALL_PATH}`, `POST ${DEVICE_CALL_HANGUP_PATH}`, `POST ${DEVICE_CALL_RELEASE_PATH}`],
}

/** Whether a paired device asks for a route outside its scopes. */
export const deviceRefused = (c: Context): boolean => {
  const source = currentRequestSource()
  const route = `${c.req.method} ${c.req.path}`
  return source?.via === 'device' && !source.scopes.some((scope) => DEVICE_ROUTES[scope].includes(route))
}
