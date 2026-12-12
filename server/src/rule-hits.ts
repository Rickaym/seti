import type { PolicyShadowCount } from '@seti/shared'
import { now } from './db.js'
import { permissionRules } from './store/permissions.js'

/** The ref the evaluator gives a rule the user stored (`policy/sources.ts`). */
const STORED = /^rule:(\d+)$/

/** Comparisons where the runtime did what Seti's deciding rule said, or Seti's own hook did it. */
const HONOURED = new Set(['agree', 'seti-hook'])

/**
 * Counts a call the user's stored rules decided, without waiting on it. Hit counts are not
 * audited: they would put every tool call in the chain.
 */
export function countRuleHits(ids: readonly number[]): void {
  if (ids.length === 0) {
    return
  }
  permissionRules.hit(ids, now()).catch((e: unknown) => {
    process.stderr.write(`rule hits: not counted: ${e instanceof Error ? e.name : 'error'}\n`)
  })
}

/** Counts a hit of the stored rule an evaluator's decision names, if it names one. */
export function countRefHit(ref: string | null): void {
  const id = ref === null ? undefined : STORED.exec(ref)?.[1]
  if (id !== undefined) {
    countRuleHits([Number(id)])
  }
}

/** Counts a hit of the rule a shadow comparison names when the runtime did what it said. */
export function countComparedHit(count: PolicyShadowCount | null): void {
  if (count !== null && HONOURED.has(count.result)) {
    countRefHit(count.rule)
  }
}
