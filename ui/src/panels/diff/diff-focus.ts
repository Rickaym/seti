import type { AgentChanges, ChangedFile } from '@seti/shared'
import { useEffect, useEffectEvent, useRef } from 'react'
import type { DiffFocus } from '@/panels/tasks/agent-panel'
import type { AgentChangesState } from './useAgentChanges'

/** The repository that holds a path the agent named, and the path inside it. */
function placeOf(data: AgentChanges, path: string): { clone: string; file: string } | null {
  const holding = data.clones
    .filter((clone) => path.startsWith(`${clone.path}/`))
    .toSorted((a, b) => b.path.length - a.path.length)[0]
  return holding === undefined ? null : { clone: holding.id, file: path.slice(holding.path.length + 1) }
}

/** The changed file a path names, relative to its repository or as the agent named it. */
export const wantedFile = (files: readonly ChangedFile[], want: string | null): ChangedFile | undefined =>
  want === null
    ? undefined
    : (files.find((file) => file.path === want) ?? files.find((file) => want.endsWith(`/${file.path}`)))

/** Switches once per opening to the repository holding the focused file; says which file to pick. */
export function useDiffFocus(state: AgentChangesState, focus: DiffFocus | null): string | null {
  const { data } = state
  const path = focus?.path ?? null
  const place = data === undefined || path === null ? null : placeOf(data, path)
  const shown = data?.changes?.clone ?? null
  const move = place !== null && shown !== null && place.clone !== shown ? place.clone : null
  const seq = focus?.seq ?? null
  const moved = useRef<number | null>(null)
  const choose = useEffectEvent((clone: string) => {
    state.choose({ clone })
  })
  useEffect(() => {
    if (move !== null && moved.current !== seq) {
      moved.current = seq
      choose(move)
    }
  }, [move, seq])
  return place !== null && place.clone === shown ? place.file : path
}
