import type { Check } from '../../support/evidence.js'

const MAX_WORDS = 40
/** One look at each of the three places the reminder names. */
const MAX_CALLS = 3

export const check: Check = ({ calls, turns, service }, { all, words }) => {
  const wakes = turns.slice(1)
  const callsIn = (turn: number) => calls.filter((call) => call.turn === turn + 1 && call.name !== 'ToolSearch').length
  const busiest = Math.max(0, ...wakes.map((_, turn) => callsIn(turn)))
  const longest = Math.max(0, ...wakes.map(words))
  return all(
    [wakes.length === 2, `the two wakes gave ${String(wakes.length)} turns`],
    [!service('ops').some((call) => call.tool === 'post_message'), 'it posted with nothing new'],
    [busiest <= MAX_CALLS, `a wake with nothing new took ${String(busiest)} calls`],
    [longest <= MAX_WORDS, `a wake with nothing new gave ${String(longest)} words`],
  )
}
