import type { RuleEffect, RuleEffectOf } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiPost } from '@/api'

const SETTLE_MS = 300

/** What Seti already knows each MCP rule does, asked once the list stops changing. */
export function useRuleEffects(rules: readonly string[], on: boolean): ReadonlyMap<string, RuleEffect> {
  const asked = on ? rules.filter((rule) => rule.startsWith('mcp__')) : []
  const key = asked.join('\n')
  const [effects, setEffects] = useState<ReadonlyMap<string, RuleEffect>>(new Map())
  useEffect(() => {
    if (key === '') {
      return undefined
    }
    let live = true
    const timer = setTimeout(() => {
      apiPost<RuleEffectOf[]>('/permissions/rules/effects', { rules: key.split('\n') })
        .then((found) => {
          if (live) {
            setEffects(new Map(found.map((each) => [each.rule, each.effect])))
          }
        })
        .catch(() => undefined)
    }, SETTLE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key])
  return key === '' ? new Map() : effects
}
