import {
  modelLabel,
  RUNTIME_NAMES,
  type RestartSessionInput,
  type RuntimeFault,
  type RuntimeOffer,
  type Task,
} from '@seti/shared'
import { ArrowRightLeft } from 'lucide-react'
import { useState } from 'react'
import { apiPost, errorText } from '@/api'
import { useConfirm } from '@/components/ui/confirm-context'
import { useCapabilities } from '@/hooks/useCapabilities'
import { useRuntimes } from '@/hooks/useRuntimes'
import { modelGroups, pickOf, pickValue, type ModelGroup, type RuntimePick } from '@/lib/runtime-pick'
import { toast } from '@/lib/toast'
import { modelQuestion } from '@/panels/tasks/useSessionRestart'

/** What a move to another runtime does, for the hint beside the list that offers it. */
export const MOVE_HINT =
  'Moves this agent to another runtime: a new session in the same folders, with a brief of its work. ' +
  'Its conversation, links and cost stay; moving back resumes its earlier session there.'

function moveQuestion(task: Task, pick: RuntimePick, running: boolean) {
  const name = RUNTIME_NAMES[pick.runtime]
  const parts = [
    `"${task.title}" starts a new ${name} session in the same folders, with ${pick.model === null ? 'its default model' : modelLabel(pick.model)}, and gets a brief of its work with its next message.`,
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

/** The agent's own runtime first, then the others in the order the server offers them. */
const ownFirst = (offers: readonly RuntimeOffer[], task: Task): RuntimeOffer[] => [
  ...offers.filter((offer) => offer.runtime === task.runtime),
  ...offers.filter((offer) => offer.runtime !== task.runtime),
]

export interface ModelSwitch {
  /** Every runtime the user has on with its models, the agent's own first; empty while loading. */
  groups: ModelGroup[]
  /** The runtimes that are on but cannot start. */
  failing: RuntimeFault[]
  /** The option the agent runs on, which matches none when its runtime no longer offers it. */
  current: string
  busy: boolean
  /** Asks, then restarts on a model of the agent's runtime or moves it to another; true once done. */
  pick: (value: string) => Promise<boolean>
}

/** Switching the agent's model on its own runtime, or moving it to another, after a confirmation. */
export function useModelSwitch(task: Task, running: boolean, onChanged: () => void): ModelSwitch {
  const runtimes = useRuntimes().data
  const offers = ownFirst(runtimes?.offers ?? [], task)
  const failing = runtimes?.failing ?? []
  const caps = useCapabilities(task)
  const confirm = useConfirm()
  const [busy, setBusy] = useState(false)
  const current = pickValue({ runtime: task.runtime, model: task.requested_model, effort: null })
  const send = async (pick: RuntimePick, done: string) => {
    setBusy(true)
    try {
      const body: RestartSessionInput = {
        interrupt: running,
        runtime: pick.runtime,
        ...(pick.model === null ? {} : { model: pick.model }),
      }
      await apiPost(`/tasks/${task.id}/session/restart`, body)
      toast.success(done)
      onChanged()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    } finally {
      setBusy(false)
    }
  }
  const pick = async (value: string) => {
    const picked = pickOf(value, offers)
    if (picked === null || value === current) {
      return false
    }
    const own = picked.runtime === task.runtime
    const model = picked.model === null ? 'the default model' : modelLabel(picked.model)
    const question = own ? modelQuestion(task, model, running, caps) : moveQuestion(task, picked, running)
    if (!(await confirm(question))) {
      return false
    }
    return send(picked, own ? `Switched to ${model}` : `Continues on ${RUNTIME_NAMES[picked.runtime]}`)
  }
  return { groups: modelGroups(offers), failing, current, busy, pick }
}
