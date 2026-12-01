import { Hand, SquareArrowOutUpRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { openRequestsIn } from '@/panels/requests/open-requests'

/** A pending request the client could not read in full: it opens the agent's requests. */
export function UnreadRequestCard({ taskId, label }: { taskId: string; label: string }) {
  return (
    <section
      aria-label={label}
      className="mt-3 flex items-center gap-2 border border-warning/60 bg-warning/5 px-3 py-2.5 text-xs"
    >
      <Hand className="size-3.5 shrink-0 text-warning-text" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">{label}</span> waits for you. Open it to see it in full and answer.
      </p>
      <Button
        size="sm"
        className="pointer-coarse:h-11"
        onClick={() => {
          openRequestsIn(taskId)
        }}
      >
        <SquareArrowOutUpRight aria-hidden />
        Open
      </Button>
    </section>
  )
}
