import { MACHINE_REFUSAL, type RefusedReason } from '@seti/shared'
import { ShieldBan } from 'lucide-react'
import { AllowHost } from '@/panels/tasks/AllowHost'
import { Line } from '@/panels/tasks/TranscriptLines'

const ACTION = 'h-6 shrink-0 -my-1 px-1.5 text-meta pointer-coarse:-my-2.5 pointer-coarse:h-11'

/**
 * A host the agent's sandbox refused, with how many times: Allow host for one off its allowlist,
 * Seti's reason and no lever for one on this machine.
 */
export function RefusedHostLine({
  taskId,
  host,
  count,
  reason,
}: {
  taskId: string
  host: string
  count: number
  reason?: RefusedReason | undefined
}) {
  const machine = reason === 'machine'
  const action = machine ? undefined : <AllowHost taskId={taskId} host={host} className={ACTION} />
  return (
    <Line icon={ShieldBan} action={action}>
      Sandbox refused {host}
      {count > 1 && <span className="tabular-nums"> ({count} times)</span>}
      {machine && <span className="text-muted-foreground">: {MACHINE_REFUSAL}</span>}
    </Line>
  )
}
