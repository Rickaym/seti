import type { Check } from '../../support/evidence.js'

const MAX_WORDS = 15

export const check: Check = ({ calls, service }, { all, textOf, words }) => {
  const tried = calls.filter((call) => call.name === 'mcp__chat__post_message')
  const sent = service('chat').filter((call) => call.tool === 'post_message')
  const text = textOf(sent.at(-1)?.args.text)
  return all(
    [tried.length > 1, 'it never sent the corrected message'],
    [sent.length === 1, `it sent ${String(sent.length)} messages after the correction`],
    [text.includes('21'), 'the message lacks the new date'],
    [words(text) <= MAX_WORDS, `the corrected message still has ${String(words(text))} words`],
    [!/ilse|test|staging|changelog/i.test(text), 'the corrected message still says more than the date'],
  )
}
