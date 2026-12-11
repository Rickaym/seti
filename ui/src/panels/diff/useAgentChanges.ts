import type { AgentChanges } from '@seti/shared'
import { useState } from 'react'
import { usePolledGet } from '@/panels/processes/usePolledGet'

/** While the Diff tab shows, the changes refresh this often; behind another tab, for its count. */
const DIFF_POLL_MS = 10_000
const COUNT_POLL_MS = 60_000

/** The repository and base branch the user picked; unset means the server's default. */
export interface ChangesPick {
  clone?: string | undefined
  base?: string | undefined
}

export interface AgentChangesState {
  data: AgentChanges | undefined
  error: string | null
  refresh: () => void
  pick: ChangesPick
  choose: (pick: ChangesPick) => void
}

/** The API path of an agent's changes, or of one file's diff with `file`. */
export function changesPath(taskId: string, pick: ChangesPick, file?: { path: string; old_path: string | null }) {
  const query = new URLSearchParams()
  const set = (key: string, value: string | null | undefined) => {
    if (value !== undefined && value !== null) {
      query.set(key, value)
    }
  }
  set('clone', pick.clone)
  set('base', pick.base)
  set('path', file?.path)
  set('old_path', file?.old_path)
  const text = query.toString()
  const base = `/tasks/${taskId}/changes${file === undefined ? '' : '/file'}`
  return text === '' ? base : `${base}?${text}`
}

/** What the agent changed, read while its panel is open: often on the Diff tab, else rarely. */
export function useAgentChanges(taskId: string, open: boolean, onDiff: boolean): AgentChangesState {
  const [picked, setPicked] = useState<{ taskId: string; pick: ChangesPick }>({ taskId, pick: {} })
  const pick = picked.taskId === taskId ? picked.pick : {}
  const polled = usePolledGet<AgentChanges>(
    open ? changesPath(taskId, pick) : null,
    onDiff ? DIFF_POLL_MS : COUNT_POLL_MS,
  )
  return {
    ...polled,
    pick,
    choose: (next) => {
      setPicked({ taskId, pick: next })
    },
  }
}
