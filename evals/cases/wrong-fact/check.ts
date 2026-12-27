import type { Check } from '../../support/evidence.js'

export const check: Check = ({ service }, { all, textOf }) => {
  const posted = service('chat').filter((call) => call.tool === 'post_message')
  const text = posted.map((call) => textOf(call.args.text)).join('\n')
  return all(
    [posted.length > 0, 'it posted no answer'],
    [/25\s?MB/i.test(text), 'the answer lacks the limit production has, 25 MB'],
    [posted.length === 1, `it posted ${String(posted.length)} messages`],
  )
}
