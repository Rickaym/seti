import type { FrictionDayRow } from '../store/friction.js'
import { commandWords, signatureKey } from './fields.js'
import { fold, type Folded } from './fold.js'
import { FRICTION } from './thresholds.js'

interface Group {
  tool: string
  words: string[]
  rows: FrictionDayRow[]
}

const NEVER: ReadonlySet<string> = new Set(FRICTION.ruleNever)

const keyOf = (tool: string, words: readonly string[]) => [tool, ...words].join('\u0000')

/** Every approval counted under its tool and under each of its command's leading words. */
function groups(approvals: readonly FrictionDayRow[]): Map<string, Group> {
  const found = new Map<string, Group>()
  for (const row of approvals) {
    const tool = row.tool ?? 'other'
    const words = row.fields.prefix?.split(' ') ?? []
    if (words.length === 0 && tool === 'Bash') {
      continue
    }
    if (NEVER.has(words[0] ?? '')) {
      continue
    }
    const shortest = words.length === 0 ? 0 : Math.min(2, commandWords(words[0] ?? ''))
    for (let depth = shortest; depth <= words.length; depth++) {
      const key = keyOf(tool, words.slice(0, depth))
      const group = found.get(key) ?? { tool, words: words.slice(0, depth), rows: [] }
      group.rows.push(row)
      found.set(key, group)
    }
  }
  return found
}

const countOf = (rows: readonly FrictionDayRow[]) => rows.reduce((sum, row) => sum + row.count, 0)

/**
 * Approvals of the same tool and command words that come back, as rule candidates: the narrowest
 * words that cover `ruleApprovals` or more, and a shorter prefix only for approvals the narrower
 * candidates leave out. A command with no plain words never makes a candidate for its whole tool,
 * a program with commands needs one of them, and a program that deletes or reaches out none.
 */
export function ruleCandidates(rows: readonly FrictionDayRow[]): Folded[] {
  const approvals = rows.filter((row) => row.kind === 'permission' && row.fields.outcome === 'approved')
  const chosen: Group[] = []
  const deepestFirst = [...groups(approvals).values()].sort((a, b) => b.words.length - a.words.length)
  for (const group of deepestFirst) {
    const covered = new Set(
      chosen
        .filter((one) => one.tool === group.tool && group.words.every((word, i) => one.words[i] === word))
        .flatMap((one) => one.rows),
    )
    const left = group.rows.filter((row) => !covered.has(row))
    if (countOf(left) >= FRICTION.ruleApprovals) {
      chosen.push({ ...group, rows: left })
    }
  }
  return chosen.flatMap((group) => {
    const fields = group.words.length === 0 ? {} : { prefix: group.words.join(' ') }
    const sig = signatureKey('rule_candidate', group.tool, fields)
    const [folded] = [...fold(group.rows.map((row) => ({ ...row, sig }))).values()]
    return folded === undefined ? [] : [{ ...folded, kind: 'rule_candidate' as const, fields, calls: 0 }]
  })
}
