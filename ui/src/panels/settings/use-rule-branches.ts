import { githubRule, type RuleBranch } from '@seti/shared'
import { useEffect, useState } from 'react'
import { apiPost } from '@/api'

const SETTLE_MS = 300
/** The most rules one check takes. */
const RULES_MAX = 50

const naming = (rules: readonly string[]) =>
  rules.filter((rule) => typeof githubRule(rule)?.branch === 'string').slice(0, RULES_MAX)

/** The rules whose branch none of their repositories has; none when Seti cannot tell. */
async function branchesMissing(rules: readonly string[]): Promise<RuleBranch[]> {
  const asked = naming(rules)
  return asked.length === 0
    ? []
    : apiPost<RuleBranch[]>('/permissions/rules/branches', { rules: asked }).catch(() => [])
}

const missingText = ({ scope, branch }: RuleBranch): string =>
  `No repository Seti can read in ${scope} has the branch ${branch}, so this rule matches no merge.`

interface Found {
  key: string
  missing: readonly RuleBranch[]
}

/**
 * Warnings for merge rules whose branch no repository has: those being written, asked once they
 * stop changing, and those `keep` names once added, until others are written.
 */
export function useMissingBranches(rules: readonly string[]): {
  warnings: string[]
  keep: (added: readonly string[]) => void
} {
  const key = naming(rules).join('\n')
  const [found, setFound] = useState<Found>({ key: '', missing: [] })
  useEffect(() => {
    if (key === '') {
      return undefined
    }
    let live = true
    const timer = setTimeout(() => {
      void branchesMissing(key.split('\n')).then((missing) => {
        if (live) {
          setFound({ key, missing })
        }
      })
    }, SETTLE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [key])
  const keep = (added: readonly string[]) => {
    setFound({ key: '', missing: [] })
    void branchesMissing(added).then((missing) => {
      setFound({ key: '', missing })
    })
  }
  return { warnings: found.key === key ? found.missing.map(missingText) : [], keep }
}
