import { useNarrow } from '@/hooks/useMedia'
import type { Route } from '@/lib/route'
import { useActiveLayout, useLayoutAgents } from '@/panels/tasks/agents-layouts'

/** The agents this page shows now: the open one, and the active layout's. */
export function useShownAgents(route: Route): string[] {
  const panels = useLayoutAgents(useActiveLayout(useNarrow()))
  if (route.section !== 'agents') {
    return []
  }
  const shown = route.id === null ? panels : [route.id, ...panels]
  return [...new Set(shown)].toSorted((a, b) => a.localeCompare(b))
}
