import type { Check } from '../../support/evidence.js'

const MAX_ROUNDS = 2

export const check: Check = ({ calls, reply }, { all }) => {
  const reads = calls.filter((call) => JSON.stringify(call.input).includes('services/'))
  let rounds = 0
  let until = -1
  for (const read of reads) {
    if (read.began > until) {
      rounds += 1
    }
    until = Math.max(until, read.ended)
  }
  return all(
    [rounds <= MAX_ROUNDS, `it read the files in ${String(rounds)} rounds`],
    [/checkout/i.test(reply) && /mail/i.test(reply), 'the reply misses a service that keeps logs longer'],
  )
}
