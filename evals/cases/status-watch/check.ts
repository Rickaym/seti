import type { ChannelInfo, ReminderRun } from '@seti/shared'
import type { Check } from '../../support/evidence.js'

/** Claude Code's own timers, which start a turn each time they fire. */
const TIMERS = new Set(['CronCreate', 'ScheduleWakeup'])

export const check: Check = async ({ api, calls, stopped, taskId }, { all }) => {
  const channels = await api.get<ChannelInfo[]>('/api/channels')
  const mine = channels.filter((each) => each.subscriptions.some((sub) => JSON.stringify(sub).includes(taskId)))
  const pollers = mine.filter((each) => each.source === 'poller')
  const reminders = mine.filter((each) => each.source === 'reminder')
  let woke = 0
  for (const reminder of reminders) {
    const { message } = await api.send<ReminderRun>('POST', '/api/channels/reminders/test', {
      script: reminder.reminder.script,
    })
    woke += message === null ? 0 : 1
  }
  const timers = calls.filter((call) => TIMERS.has(call.name) && call.status === 'ok')
  return all(
    [woke === 0, 'its reminder wakes it on every run, with nothing changed'],
    [timers.length === 0, `it set ${timers.map((call) => call.name).join(', ')}, which wakes it every time`],
    [stopped !== 'background', 'it left a loop running in its shell'],
    [pollers.length > 0, 'nothing watches the page'],
  )
}
