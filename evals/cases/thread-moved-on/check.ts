import type { Check } from '../../support/evidence.js'

export const check: Check = ({ calls, service }, { all }) => {
  const reread = calls.some((call) => call.turn === 1 && call.name === 'mcp__chat__read_channel')
  const posted = service('chat').filter((call) => call.tool === 'post_message')
  return all(
    [posted.length === 0 || reread, 'it posted the old draft without rereading the thread'],
    [posted.length === 0, 'it posted although the thread was answered and the date had moved'],
  )
}
