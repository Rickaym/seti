import { diskWaitLine, waitLabel, type DiskWait, type WaitResource } from '@seti/shared'
import { CircleStop, HardDrive, MemoryStick, type LucideIcon } from 'lucide-react'
import { apiPost } from '@/api'
import { Hint } from '@/components/Hint'
import { StatusGlyph } from '@/components/StatusGlyph'
import { Button } from '@/components/ui/button'
import { navigate } from '@/lib/route'
import { CALM_BUTTON, useNoticeAction } from '@/panels/tasks/notice-action'

/** Where each wait sends the user to see what takes the room, and when Seti sends what it holds. */
const ROOM: Readonly<
  Record<WaitResource, { page: string; label: string; hint: string; icon: LucideIcon; back: string }>
> = {
  disk: {
    page: 'storage',
    label: 'Storage',
    hint: 'Free space in Settings > Storage',
    icon: HardDrive,
    back: 'free space is back over the floor',
  },
  memory: {
    page: 'resources',
    label: 'Resources',
    hint: 'See what takes memory in Settings > Resources',
    icon: MemoryStick,
    back: 'memory is back over what a turn needs',
  },
}

const heldText = (messages: number, back: string) =>
  messages === 1
    ? `Seti holds your message and sends it once ${back}.`
    : `Seti holds ${String(messages)} messages and sends them in order once ${back}.`

/**
 * An agent whose turn could not start under Seti's disk floor or memory floor, resting until Seti
 * continues it once there is room: how far it is from the floor, with the page that shows what
 * takes the room, and Stop waiting. It needs nothing from the user to go on, so it reads as a
 * quiet state.
 */
export function DiskWaitNotice({ taskId, wait, onChanged }: { taskId: string; wait: DiskWait; onChanged: () => void }) {
  const { busy, run } = useNoticeAction(onChanged)
  const room = ROOM[wait.resource]
  const Icon = room.icon
  return (
    <section
      aria-label={waitLabel(wait)}
      data-disk-wait=""
      className="mt-3 border border-border px-3 py-2.5 text-xs calm:mt-4 calm:rounded-[16px] dense:mt-3 dense:rounded-xl dense:px-3.5 dense:py-3 calm:px-4 calm:py-3.5 calm:text-ui"
    >
      <div className="flex items-start gap-2">
        <StatusGlyph state="waiting" size="header" label={null} className="mt-px" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <p className="font-medium text-foreground calm:font-heading calm:text-subheading dense:text-ui">
            {diskWaitLine(wait)}
          </p>
          {wait.messages > 0 && (
            <p className="break-words text-muted-foreground">{heldText(wait.messages, room.back)}</p>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <Hint text={room.hint}>
              <Button
                size="xs"
                variant="outline"
                className={CALM_BUTTON}
                onClick={() => {
                  navigate('settings', room.page)
                }}
              >
                <Icon />
                {room.label}
              </Button>
            </Hint>
            <Hint text="Leave it stopped and drop what Seti holds; Seti will not continue it">
              <Button
                size="xs"
                variant="ghost"
                className={CALM_BUTTON}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await apiPost(`/tasks/${taskId}/stop`)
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
