import { UPGRADE_STAGES, type SetiUpgradeRun, type SetiUpgradeStatus } from '@seti/shared'
import { Check, Circle, CircleAlert, CircleArrowUp, CircleCheck, LoaderCircle, X } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Markdown } from '@/components/Markdown'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  closeUpgrade,
  onUpgradeEnded,
  openUpgrade,
  resumeUpgradeWatch,
  startUpgrade,
  upgradeStore,
} from '@/lib/seti-upgrade'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  endLine,
  failedTitle,
  STAGE_LABELS,
  turnsLine,
  upgradeNotes,
  VERIFICATION_LINES,
  VERIFICATION_NOT_RECORDED,
} from './upgrade-text'

const FOOTER_BUTTON = 'max-md:h-11'

function tellEnd(run: SetiUpgradeRun): void {
  if (run.outcome === 'succeeded') {
    toast.success(endLine(run))
    return
  }
  toast.error(failedTitle(run), {
    description: endLine(run),
    action: {
      label: 'Details',
      arms: false,
      onClick: () => {
        openUpgrade(run.id)
      },
    },
  })
}

function Confirm({ status, onClose }: { status: SetiUpgradeStatus; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const release = status.release
  if (release === null) {
    return <p className="text-muted-foreground">No newer Seti release is out.</p>
  }
  const notes = upgradeNotes(release)
  const update = async () => {
    setBusy(true)
    const error = await startUpgrade(release.version)
    if (error !== null) {
      toast.error('Seti did not start the update', { description: error })
      setBusy(false)
    }
  }
  return (
    <>
      {notes.length > 0 && (
        <section aria-label="Upgrade notes" className="space-y-1 rounded-lg border border-border bg-muted/40 p-3">
          <h3 className="font-semibold">Read before updating</h3>
          <ul className="space-y-1">
            {notes.map((text) => (
              <li key={text}>
                <Markdown text={text} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <p>
        Seti downloads {release.version}, checks it against its checksums, backs up the database and restarts. If the
        new release does not start, Seti goes back to the one it runs now.
      </p>
      <p data-running-turns={status.running_turns} className="text-muted-foreground">
        {turnsLine(status.running_turns)}
      </p>
      <DialogFooter>
        <Button variant="outline" className={FOOTER_BUTTON} onClick={onClose}>
          <X />
          Cancel
        </Button>
        <Button className={FOOTER_BUTTON} disabled={busy} onClick={() => void update()}>
          {busy ? <LoaderCircle className="animate-spin" /> : <CircleArrowUp />}
          Update
        </Button>
      </DialogFooter>
    </>
  )
}

const stepOf = (index: number, at: number) => {
  if (index === at) {
    return 'current'
  }
  return index < at ? 'done' : 'waiting'
}

function Progress({ run, reconnecting }: { run: SetiUpgradeRun; reconnecting: boolean }) {
  const at = run.stage === null ? 0 : UPGRADE_STAGES.indexOf(run.stage)
  return (
    <>
      <ol aria-label="Update steps" className="space-y-1.5">
        {UPGRADE_STAGES.map((stage, index) => {
          const step = stepOf(index, at)
          const Icon = { done: Check, current: LoaderCircle, waiting: Circle }[step]
          return (
            <li
              key={stage}
              data-step={step}
              aria-current={step === 'current' ? 'step' : undefined}
              className={cn('flex items-center gap-2', step === 'waiting' && 'text-muted-foreground')}
            >
              <Icon aria-hidden className={cn('size-4', step === 'current' && 'animate-spin')} />
              {STAGE_LABELS[stage]}
            </li>
          )
        })}
      </ol>
      <p className="text-muted-foreground">
        {reconnecting
          ? 'Seti is restarting; this page reconnects by itself.'
          : 'Closing this keeps the update going; About shows how it goes.'}
      </p>
    </>
  )
}

function Verification({ run }: { run: SetiUpgradeRun }) {
  return (
    <p data-verification={run.verification ?? 'not-recorded'} className="text-muted-foreground">
      {run.verification === null ? VERIFICATION_NOT_RECORDED : VERIFICATION_LINES[run.verification]}
    </p>
  )
}

function Result({ run }: { run: SetiUpgradeRun }) {
  if (run.outcome === 'succeeded') {
    return (
      <div data-upgrade-result="succeeded" className="space-y-2">
        <p className="flex items-center gap-2">
          <CircleCheck aria-hidden className="size-4 shrink-0 text-primary" />
          {endLine(run)}. This page loads the new version by itself.
        </p>
        <Verification run={run} />
      </div>
    )
  }
  return (
    <div data-upgrade-result={run.outcome} className="min-h-0 space-y-2">
      <p className="flex items-center gap-2">
        <CircleAlert aria-hidden className="size-4 shrink-0 text-destructive" />
        {endLine(run)}.
      </p>
      <Verification run={run} />
      {run.log_tail.length > 0 && (
        <pre
          aria-label="Update log"
          className="max-h-[min(16rem,40dvh)] overflow-auto rounded-lg border border-border bg-muted/40 p-2 font-mono text-meta whitespace-pre-wrap"
        >
          {run.log_tail.join('\n')}
        </pre>
      )}
      <p className="text-muted-foreground">On the host, seti logs shows why.</p>
    </div>
  )
}

function titleOf(run: SetiUpgradeRun | null, status: SetiUpgradeStatus | null, following: string | null): string {
  if (run !== null && (run.outcome === 'running' || run.id === following)) {
    return run.outcome === 'failed' || run.outcome === 'lost' ? failedTitle(run) : endLine(run)
  }
  const release = status?.release ?? null
  return release === null ? 'Update Seti' : `Update to Seti ${release.version}`
}

function Body({ onClose }: { onClose: () => void }) {
  const { status, reconnecting, following } = useSyncExternalStore(upgradeStore.subscribe, upgradeStore.getSnapshot)
  const run = status?.run ?? null
  const shown = run !== null && (run.outcome === 'running' || run.id === following) ? run : null
  return (
    <>
      <DialogHeader>
        <DialogTitle>{titleOf(run, status, following)}</DialogTitle>
      </DialogHeader>
      {status === null && <p className="text-muted-foreground">Asking Seti...</p>}
      {status !== null && shown === null && <Confirm status={status} onClose={onClose} />}
      {shown?.outcome === 'running' && <Progress run={shown} reconnecting={reconnecting} />}
      {shown !== null && shown.outcome !== 'running' && <Result run={shown} />}
    </>
  )
}

/** Update's confirm step, progress and result, over every page; tells a run's end once. */
export function SetiUpgradeDialog() {
  const { dialog } = useSyncExternalStore(upgradeStore.subscribe, upgradeStore.getSnapshot)
  useEffect(() => {
    resumeUpgradeWatch()
    return onUpgradeEnded(tellEnd)
  }, [])
  return (
    <Dialog
      open={dialog}
      onOpenChange={(open) => {
        if (!open) {
          closeUpgrade()
        }
      }}
    >
      <DialogContent aria-describedby={undefined} className="flex max-h-[85dvh] flex-col gap-3 sm:max-w-md">
        {dialog && <Body onClose={closeUpgrade} />}
      </DialogContent>
    </Dialog>
  )
}
