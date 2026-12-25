import { processesLabel } from '@/panels/processes/useAgentProcesses'
import type { PanelTab } from '@/panels/tasks/agent-panel'

/** What the panel's view icons count: running processes, changed files and unsent notes. */
export interface TabCounts {
  running: number
  changed: number | null
  notes: number
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** The view's accessible name, which also says its counts: "Diff, 4 changed files, 2 notes". */
export function tabName(tab: PanelTab, counts: TabCounts): string {
  if (tab === 'processes') {
    return processesLabel(counts.running)
  }
  if (tab !== 'diff') {
    return tab === 'files' ? 'Files' : 'Terminal'
  }
  const parts = ['Diff']
  if (counts.changed !== null) {
    parts.push(plural(counts.changed, 'changed file'))
  }
  if (counts.notes > 0) {
    parts.push(plural(counts.notes, 'note'))
  }
  return parts.join(', ')
}

/** A count drawn on a view's icon: a plain count, or the review notes still to send. */
interface TabBadge {
  kind: 'count' | 'notes'
  count: number
}

/** The badges a view's icon carries; a zero count shows none. */
export function tabBadges(tab: PanelTab, counts: TabCounts): TabBadge[] {
  if (tab === 'processes') {
    return counts.running > 0 ? [{ kind: 'count', count: counts.running }] : []
  }
  if (tab !== 'diff') {
    return []
  }
  const badges: TabBadge[] = []
  if (counts.changed !== null && counts.changed > 0) {
    badges.push({ kind: 'count', count: counts.changed })
  }
  if (counts.notes > 0) {
    badges.push({ kind: 'notes', count: counts.notes })
  }
  return badges
}

/** Where an arrow, Home or End moves focus in a row of `count` tabs, wrapping at its ends. */
export function stepTab(from: number, key: string, count: number): number | null {
  if (count === 0) {
    return null
  }
  switch (key) {
    case 'ArrowRight':
      return (from + 1) % count
    case 'ArrowLeft':
      return (from - 1 + count) % count
    case 'Home':
      return 0
    case 'End':
      return count - 1
    default:
      return null
  }
}
