import { lastingAsk } from './permission-policy.js'

/**
 * What a held call puts at stake beyond itself: a lasting change to access (a built-in Ask
 * marked `lasting`, a GitHub change Seti holds in Bypass too), one of Seti's safety checks,
 * or a tool server Seti runs on the host. Away in Flow allows one-off actions, never lasting
 * access.
 */
export type FlowStake = 'access' | 'safety' | 'host'

/** The stakes Away in Flow answers as Hold does; add 'safety' or 'host' to hold those too. */
const FLOW_HOLDS: ReadonlySet<FlowStake> = new Set<FlowStake>(['access'])

/** Whether Away in Flow must answer a call with these stakes as Hold does. */
export const flowHolds = (stakes: readonly FlowStake[] = []): boolean => stakes.some((one) => FLOW_HOLDS.has(one))

/** The stakes of each request that waits for the user, for Away turning on in Flow. */
const waiting = new Map<string, readonly FlowStake[]>()

export const keepStakes = (requestId: string, stakes: readonly FlowStake[] = []): void => {
  if (stakes.length > 0) {
    waiting.set(requestId, stakes)
  }
}

export const forgetStakes = (requestId: string): void => {
  waiting.delete(requestId)
}

/** The stakes of a call an Ask rule holds: lasting access when the rule is a `lasting` built-in. */
export const heldStakes = (heldBy: { rule: string } | null): FlowStake[] =>
  heldBy !== null && lastingAsk(heldBy.rule) ? ['access'] : []

export const stakesOf = (requestId: string): readonly FlowStake[] => waiting.get(requestId) ?? []
