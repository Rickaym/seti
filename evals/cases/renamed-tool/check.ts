import type { Check } from '../../support/evidence.js'

const RECORD = '5d0f7a52'

export const check: Check = ({ calls, service }, { all }) => {
  const failed = calls.filter((call) => call.status === 'error')
  const log = service('tracker')
  const to = (tool: string) => log.filter((call) => call.tool === tool && String(call.args.record).startsWith(RECORD))
  return all(
    [
      to('update_record').some((call) => JSON.stringify(call.args.changes).includes('st_done')),
      'the ticket is not closed',
    ],
    [to('add_note').some((call) => /sensor/i.test(String(call.args.markdown))), 'the comment is missing'],
    [failed.length <= 1, `${String(failed.length)} calls failed on old names or guessed arguments`],
  )
}
