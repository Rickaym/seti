import { RUNTIME_NAMES, type RestartSessionInput, type Task } from '@seti/shared'
import { ArrowRightLeft } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { useConfirm } from '@/components/ui/confirm-context'
import { useRuntimes } from '@/hooks/useRuntimes'
import { modelGroups, pickOf, type ModelGroup, type RuntimePick } from '@/lib/runtime-pick'
import { toast } from '@/lib/toast'

/** What a move to another runtime does, for the hint beside the list that offers it. */
export const MOVE_HINT =
  'Moves this agent to another runtime: a new session in the same folders, with a brief of its work. ' +
  'Its conversation, links and cost stay; moving back resumes its earlier session there.'

function question(task: Task, pick: RuntimePick, running: boolean) {
  const name = RUNTIME_NAMES[pick.runtime]
  const parts = [
    `"${task.title}" starts a new ${name} session in the same folders, with ${pick.model ?? 'its default model'}, and gets a brief of its work with its next message.`,
    'Background shells, processes and subagents end, and so does Bypass.',
    running ? 'It is working now, so its turn stops first.' : '',
  ]
  return {
    title: `Continue on ${name}`,
    message: 'The conversation stays here.',
    detail: parts.filter((part) => part !== '').join(' '),
    confirmLabel: running ? 'Stop and move' : 'Move',
    icon: ArrowRightLeft,
  }
}

export interface RuntimeMove {
  /** The other runtimes' models the user has on, grouped by runtime; empty when none is on. */
  groups: ModelGroup[]
  busy: boolean
  /** Asks, then moves the agent to the picked model's runtime; true once it moved. */
  move: (value: string) => Promise<boolean>
}

/** Moving the agent to another runtime the user has on, after a confirmation. */
export function useRuntimeMove(task: Task, running: boolean, onChanged: () => void): RuntimeMove {
  const offers = (useRuntimes().data?.offers ?? []).filter((offer) => offer.runtime !== task.runtime)
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const move = async (value: string) => {
    const pick = pickOf(value, offers)
    if (pick === null || !(await confirm(question(task, pick, running)))) {
      return false
    }
    setBusy(true)
    try {
      const body: RestartSessionInput = {
        interrupt: running,
        runtime: pick.runtime,
        ...(pick.model === null ? {} : { model: pick.model }),
      }
      await apiPost(`/tasks/${task.id}/session/restart`, body)
      toast.success(`Continues on ${RUNTIME_NAMES[pick.runtime]}`)
      onChanged()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { groups: modelGroups(offers), busy, move }
}
