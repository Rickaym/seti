import type { Task } from '@seti/shared'
import { ArrowRightLeft } from 'lucide-react'
import { ModelSelect } from '@/components/ModelSelect'
import { MOVE_HINT, useRuntimeMove } from '@/panels/tasks/useRuntimeMove'

/** The classic layout's way to move the agent to another runtime; hidden while none is on. */
export function ContinueOn({ task, running, onChanged }: { task: Task; running: boolean; onChanged: () => void }) {
  const { groups, busy, move } = useRuntimeMove(task, running, onChanged)
  if (groups.length === 0) {
    return null
  }
  return (
    <div className="grid content-start gap-1" data-testid="continue-on">
      <ModelSelect
        icon={<ArrowRightLeft className="size-3.5" />}
        label="Continue on"
        hint={MOVE_HINT}
        value=""
        placeholder="Continue on"
        groups={groups}
        disabled={busy}
        size="default"
        onChange={(value) => {
          void move(value)
        }}
      />
      <p className="text-2xs text-muted-foreground">Another runtime, with a brief of the work</p>
    </div>
  )
}
