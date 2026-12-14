import { ShieldBan } from 'lucide-react'
import { AllowHost } from '@/panels/tasks/AllowHost'
import { Line } from '@/panels/tasks/TranscriptLines'

const ACTION = 'h-6 shrink-0 -my-1 px-1.5 text-meta pointer-coarse:-my-2.5 pointer-coarse:h-11'

/** A host the agent's sandbox refused, with how many times, and Allow host. */
export function RefusedHostLine({ taskId, host, count }: { taskId: string; host: string; count: number }) {
  return (
    <Line icon={ShieldBan} action={<AllowHost taskId={taskId} host={host} className={ACTION} />}>
      Sandbox refused {host}
      {count > 1 && <span className="tabular-nums"> ({count} times)</span>}
    </Line>
  )
}
