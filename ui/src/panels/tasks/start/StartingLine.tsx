import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Line } from '@/panels/tasks/TranscriptLines'

function Spinner({ className }: { className?: string }) {
  return <Loader2 aria-hidden className={cn(className, 'animate-spin calm:text-running')} />
}

/** A quiet tool-style line in the Calm column under the first message while the agent is set up. */
export function StartingLine({ text }: { text: string }) {
  return (
    <div role="status" data-starting-line="" className="mt-2 hidden min-h-7 items-center calm:flex">
      <Line icon={Spinner}>{text}</Line>
    </div>
  )
}
