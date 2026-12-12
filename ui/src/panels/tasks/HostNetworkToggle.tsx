import {
  HOST_NETWORK_CONSEQUENCE,
  HOST_NETWORK_HINT,
  OPEN_NOTE_MAX,
  OPEN_NOTE_MIN,
  OPEN_REASON_LABELS,
  OPEN_REASONS,
  type OpenReason,
  type Task,
} from '@seti/shared'
import { Check, Globe, X } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText } from '@/api'
import { SettingSwitch } from '@/components/SettingSwitch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { SANDBOX_RESTARTS } from '@/panels/tasks/setting-actions'

const TAP = 'pointer-coarse:h-11'

interface Change {
  host_network: boolean
  open_reason?: OpenReason
  open_note?: string
}

/** Saves the switch from the agent's next turn; false when Seti refused the change. */
async function save(task: Task, change: Change, running: boolean, onChanged: () => void): Promise<boolean> {
  try {
    await apiPatch<Task>(`/tasks/${task.id}`, change)
    toast.success(running ? 'Applies from the next turn, or restart now' : 'Applies from the next turn')
    onChanged()
    return true
  } catch (e) {
    toast.error(errorText(e))
    return false
  }
}

function ReasonChips({ reason, onPick }: { reason: OpenReason | null; onPick: (reason: OpenReason) => void }) {
  return (
    <div role="group" aria-label="Why it needs Host network" className="flex flex-wrap gap-1.5">
      {OPEN_REASONS.map((each) => (
        <Button
          key={each}
          type="button"
          size="sm"
          variant={reason === each ? 'default' : 'outline'}
          aria-pressed={reason === each}
          className={TAP}
          onClick={() => {
            onPick(each)
          }}
        >
          {OPEN_REASON_LABELS[each]}
        </Button>
      ))}
    </div>
  )
}

interface TurnOnProps {
  open: boolean
  onClose: () => void
  onTurnOn: (pick: { reason: OpenReason; note?: string }) => Promise<boolean>
}

/** Asks why before Host network goes on: SIP or UDP, a service here, or Other with a short note. */
function TurnOnDialog({ open, onClose, onTurnOn }: TurnOnProps) {
  const noteId = useId()
  const [reason, setReason] = useState<OpenReason | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const noteOk = note.trim().length >= OPEN_NOTE_MIN
  const ready = reason !== null && (reason !== 'other' || noteOk)
  const turnOn = async () => {
    if (reason === null) {
      return
    }
    setBusy(true)
    const done = await onTurnOn(reason === 'other' ? { reason, note: note.trim() } : { reason })
    setBusy(false)
    if (done) {
      setReason(null)
      setNote('')
    }
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent className="!max-w-md gap-4" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Turn on Host network</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{HOST_NETWORK_CONSEQUENCE}</p>
        <ReasonChips reason={reason} onPick={setReason} />
        {reason === 'other' && (
          <div className="grid gap-1.5">
            <label htmlFor={noteId} className="text-xs text-muted-foreground">
              {`Why, in ${String(OPEN_NOTE_MIN)} to ${String(OPEN_NOTE_MAX)} characters`}
            </label>
            <Input
              id={noteId}
              value={note}
              maxLength={OPEN_NOTE_MAX}
              className={TAP}
              onChange={(e) => {
                setNote(e.target.value)
              }}
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" className={TAP} disabled={busy} onClick={onClose}>
            <X />
            Cancel
          </Button>
          <Button size="sm" className={TAP} disabled={!ready || busy} aria-busy={busy} onClick={() => void turnOn()}>
            <Check />
            Turn on
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * The agent's Host network switch, off by default and muted while off: on, its sandbox shares
 * this machine's network. Turning it on asks why first; turning it off asks nothing.
 */
export function HostNetworkToggle({
  task,
  running,
  onChanged,
}: {
  task: Task
  running: boolean
  onChanged: () => void
}) {
  const [asking, setAsking] = useState(false)
  return (
    <span className="flex items-center gap-1.5">
      <Globe aria-hidden className={cn('size-3.5', task.host_network ? 'text-foreground' : 'text-muted-foreground')} />
      <SettingSwitch
        showLabel
        checked={task.host_network}
        onCheckedChange={(on) => {
          if (on) {
            setAsking(true)
          } else {
            void save(task, { host_network: false }, running, onChanged)
          }
        }}
        label="Host network"
        hint={`${HOST_NETWORK_HINT} ${SANDBOX_RESTARTS}`}
      />
      <TurnOnDialog
        open={asking}
        onClose={() => {
          setAsking(false)
        }}
        onTurnOn={async (pick) => {
          const done = await save(
            task,
            {
              host_network: true,
              open_reason: pick.reason,
              ...(pick.note === undefined ? {} : { open_note: pick.note }),
            },
            running,
            onChanged,
          )
          if (done) {
            setAsking(false)
          }
          return done
        }}
      />
    </span>
  )
}
