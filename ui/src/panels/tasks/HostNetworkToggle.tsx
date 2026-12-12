import {
  CLOUD_IDENTITY_ASK,
  HOST_NETWORK_CONSEQUENCE,
  HOST_NETWORK_HINT,
  HOST_NETWORK_LIMITS,
  OPEN_NOTE_MAX,
  OPEN_NOTE_MIN,
  OPEN_REASON_LABELS,
  OPEN_REASONS,
  type OpenReason,
  type Task,
} from '@seti/shared'
import { Check, Globe, RotateCw, X } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPatch, errorText, RequestError } from '@/api'
import { SettingSwitch } from '@/components/SettingSwitch'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useSystem } from '@/hooks/useSystem'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { SANDBOX_RESTARTS } from '@/panels/tasks/setting-actions'
import { useRestartAction } from '@/panels/tasks/useSessionRestart'

const TAP = 'pointer-coarse:h-11'

/** Seti's answer while this machine has a cloud identity the user has not said yes to. */
const CLOUD_ASK_STATUS = 428

interface Change {
  host_network: boolean
  open_reason?: OpenReason
  open_note?: string
  cloud_identity_ok?: true
}

type Saved = 'done' | 'cloud' | 'failed'

/** Saves the switch; `cloud` when Seti first wants the user's word on the cloud identity. */
async function save(task: Task, change: Change, onChanged: () => void): Promise<Saved> {
  try {
    await apiPatch<Task>(`/tasks/${task.id}`, change)
    onChanged()
    return 'done'
  } catch (e) {
    if (e instanceof RequestError && e.status === CLOUD_ASK_STATUS) {
      return 'cloud'
    }
    toast.error(errorText(e))
    return 'failed'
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

interface Pick {
  reason: OpenReason
  note?: string
}

interface TurnOnProps {
  open: boolean
  /** This machine answers on its cloud metadata address: the second question is up. */
  cloud: boolean
  onClose: () => void
  onTurnOn: (pick: Pick) => Promise<void>
}

function NoteField({ note, onNote }: { note: string; onNote: (note: string) => void }) {
  const id = useId()
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        {`Why, in ${String(OPEN_NOTE_MIN)} to ${String(OPEN_NOTE_MAX)} characters`}
      </label>
      <Input
        id={id}
        value={note}
        maxLength={OPEN_NOTE_MAX}
        className={TAP}
        onChange={(e) => {
          onNote(e.target.value)
        }}
      />
    </div>
  )
}

/**
 * Asks why before Host network goes on: SIP or UDP, a service here, or Other with a short note;
 * then, where this machine has a cloud identity, whether the agent may use it.
 */
function TurnOnDialog({ open, cloud, onClose, onTurnOn }: TurnOnProps) {
  const [reason, setReason] = useState<OpenReason | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = reason !== null && (reason !== 'other' || note.trim().length >= OPEN_NOTE_MIN)
  const turnOn = async () => {
    if (reason === null) {
      return
    }
    setBusy(true)
    await onTurnOn(reason === 'other' ? { reason, note: note.trim() } : { reason })
    setBusy(false)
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
          <DialogTitle>{cloud ? "This machine's cloud identity" : 'Turn on Host network'}</DialogTitle>
        </DialogHeader>
        {cloud ? (
          <p className="text-sm">{CLOUD_IDENTITY_ASK}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{HOST_NETWORK_CONSEQUENCE}</p>
            <p className="text-sm text-muted-foreground">{HOST_NETWORK_LIMITS}</p>
            <ReasonChips reason={reason} onPick={setReason} />
            {reason === 'other' && <NoteField note={note} onNote={setNote} />}
          </>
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

/** What the switch shows after a change while a turn runs in the old sandbox. */
function Pending({ on, onRestart }: { on: boolean; onRestart: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      {on ? 'On from the next turn' : 'Off when this turn ends'}
      <Button variant="outline" size="sm" className={TAP} onClick={onRestart}>
        <RotateCw />
        Restart now
      </Button>
    </span>
  )
}

/** What the toast says once the change is saved; off ends an idle agent's open sandbox at once. */
function doneText(on: boolean, running: boolean): string {
  if (on) {
    return running ? 'Applies from the next turn, or restart now' : 'Applies from the next turn'
  }
  return running ? 'Off when this turn ends, or restart now' : 'Host network off'
}

interface ToggleProps {
  task: Task
  running: boolean
  onChanged: () => void
}

/**
 * The agent's Host network switch, off by default and muted while off: on, its sandbox shares
 * this machine's network. Turning it on asks why first; turning it off asks nothing and ends the
 * open sandbox at once, or as the running turn ends. Disabled, with the reason, where the kernel
 * cannot keep TCP ports from the agent.
 */
export function HostNetworkToggle({ task, running, onChanged }: ToggleProps) {
  const restart = useRestartAction(task, running, onChanged)
  const unavailable = useSystem().data?.sandbox.host_network ?? null
  const [asking, setAsking] = useState(false)
  const [cloud, setCloud] = useState(false)
  const [pending, setPending] = useState(false)
  const [wasRunning, setWasRunning] = useState(running)
  if (running !== wasRunning) {
    setWasRunning(running)
    setPending(false)
  }
  const finish = (saved: Saved, on: boolean) => {
    if (saved !== 'done') {
      return
    }
    toast.success(doneText(on, running))
    setPending(running)
    setAsking(false)
    setCloud(false)
  }
  const turnOn = async (pick: Pick) => {
    const change: Change = { host_network: true, open_reason: pick.reason }
    const saved = await save(
      task,
      {
        ...change,
        ...(pick.note === undefined ? {} : { open_note: pick.note }),
        ...(cloud ? { cloud_identity_ok: true } : {}),
      },
      onChanged,
    )
    setCloud(saved === 'cloud' || (cloud && saved === 'failed'))
    finish(saved, true)
  }
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Globe aria-hidden className={cn('size-3.5', task.host_network ? 'text-foreground' : 'text-muted-foreground')} />
      <SettingSwitch
        showLabel
        checked={task.host_network}
        onCheckedChange={(on) => {
          if (on) {
            setAsking(true)
          } else {
            void save(task, { host_network: false }, onChanged).then((saved) => {
              finish(saved, false)
            })
          }
        }}
        label="Host network"
        disabled={unavailable !== null && !task.host_network}
        hint={unavailable !== null && !task.host_network ? unavailable : `${HOST_NETWORK_HINT} ${SANDBOX_RESTARTS}`}
      />
      {unavailable !== null && !task.host_network && (
        <span className="text-xs text-muted-foreground">Not on this machine</span>
      )}
      {pending && <Pending on={task.host_network} onRestart={() => void restart()} />}
      <TurnOnDialog
        open={asking}
        cloud={cloud}
        onClose={() => {
          setAsking(false)
          setCloud(false)
        }}
        onTurnOn={turnOn}
      />
    </span>
  )
}
