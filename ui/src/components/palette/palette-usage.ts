import { queryBand, resultBand, type AnalyticsProps } from '@seti/shared'
import { reportUsage } from '@/lib/usage-events'
import { PLACE_GROUPS, type PlaceKind } from './places'
import type { PaletteEntry } from './rank'

type Target = AnalyticsProps<'palette_used'>['target']

/** Each command group by its heading; a command's entry id starts `cmd:`. */
const COMMAND_TARGETS: Partial<Record<string, Target>> = {
  'Current agent': 'current_agent',
  General: 'general',
  View: 'view',
  Settings: 'settings_command',
}

/** Each kind of place by its heading, as `PLACE_GROUPS` names them. */
const PLACE_TARGETS = new Map<string, Target>(
  (Object.entries(PLACE_GROUPS) as [PlaceKind, string][]).map(([kind, heading]) => [heading, kind]),
)

/** Where a pick went, by the kind of place or the group of command alone; never its title. */
export function targetOf(entry: Pick<PaletteEntry, 'id' | 'group'>): Target | null {
  return entry.id.startsWith('cmd:') ? (COMMAND_TARGETS[entry.group] ?? null) : (PLACE_TARGETS.get(entry.group) ?? null)
}

/** Reports a pick in the palette by mode, target, query length band and result count band. */
export function reportPalettePick(
  mode: AnalyticsProps<'palette_used'>['mode'],
  target: Target | null,
  term: string,
  results: number,
): void {
  if (target !== null) {
    reportUsage('palette_used', { mode, target, query: queryBand(term.trim().length), results: resultBand(results) })
  }
}
