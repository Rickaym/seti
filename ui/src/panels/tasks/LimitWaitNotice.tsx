import { LIMIT_WAIT_LABEL, type Task } from '@seti/shared'
import { CircleStop, Play } from 'lucide-react'
import { useRef, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { useMinute } from '@/hooks/useMinute'
import { toast } from '@/lib/toast'
import { retryTurn } from '@/panels/tasks/retry-turn'
import { limitLine } from '@/panels/tasks/status-label'

const CALM_BUTTON = 'calm:h-9 calm:rounded-[10px] calm:px-3.5 calm:text-sm dense:h-8 dense:px-3'

/** Runs one of the notice's actions once at a time; a failure stays until dismissed. */
function useAction(onChanged: () => void) {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const run = async (act: () => Promise<void>) => {
    if (sending.current) {
      return
    }
    sending.current = true
    setBusy(true)
    try {
      await act()
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  return { busy, run }
}

/**
 * An agent a usage limit stopped, resting until Seti continues it: when and why, with Continue
 * now and Stop waiting. It needs nothing from the user, so it reads as a quiet state.
 */
export function LimitWaitNotice({ task, onChanged }: { task: Task; onChanged: () => void }) {
  const now = useMinute()
  const { busy, run } = useAction(onChanged)
  const reason = task.limit_wait?.reason ?? null
  return (
    <section
      aria-label={LIMIT_WAIT_LABEL}
      data-limit-wait=""
      className="mt-3 border border-border px-3 py-2.5 text-xs calm:mt-4 calm:rounded-[16px] dense:mt-3 dense:rounded-xl dense:px-3.5 dense:py-3 calm:px-4 calm:py-3.5 calm:text-[13px]"
    >
      <div className="flex items-start gap-2">
        <StatusGlyph state="waiting" size="header" label={null} className="mt-px" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-medium text-foreground calm:text-[15px] calm:font-semibold dense:text-sm">
            {limitLine(task, now)}
          </p>
          {reason !== null && <p className="break-words text-muted-foreground">{reason}</p>}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Hint text="Send its last message again now, as Retry turn does">
              <Button
                size="xs"
                variant="outline"
                className={CALM_BUTTON}
                disabled={busy}
                onClick={() => void run(async () => retryTurn(task.id))}
              >
                <Play />
                Continue now
              </Button>
            </Hint>
            <Hint text="Leave it stopped; Seti will not continue it when the limit resets">
              <Button
                size="xs"
                variant="ghost"
                className={CALM_BUTTON}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await apiPost(`/tasks/${task.id}/stop`)
                  })
                }
              >
                <CircleStop />
                Stop waiting
              </Button>
            </Hint>
          </div>
        </div>
      </div>
    </section>
  )
}
