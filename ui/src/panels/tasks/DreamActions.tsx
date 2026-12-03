import type { DreamRun, DreamTidy, Revision } from '@seti/shared'
import { ChevronDown, Moon } from 'lucide-react'
import { useState } from 'react'
import { ToggleButton } from '@/components/ToggleButton'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DreamTidied } from './DreamTidied'
import { MemoryChanges } from './MemoryDiff'
import { useDreams, useNightly } from './useDreams'

const CONSEQUENCE = 'text-2xs text-muted-foreground'

const STATE_WORDS: Record<DreamRun['state'], string> = {
  planned: 'planned tonight',
  skipped: 'skipped',
  running: 'dreaming now',
  done: 'done',
  stopped: 'stopped',
  cut: 'cut short',
  failed: 'failed',
}

function ReportList({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) {
    return null
  }
  return (
    <div className="grid gap-0.5">
      <p className="text-2xs font-medium">{title}</p>
      <ul className="grid list-disc gap-0.5 pl-4 text-2xs text-muted-foreground">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  )
}

/** What the dream cost and took, and the prompt wording it ran under, for tuning. */
function dreamFooter(run: DreamRun): string {
  const steps = `${String(run.steps)} ${run.steps === 1 ? 'step' : 'steps'}`
  const prompt = run.prompt_version === null ? [] : [`prompt ${run.prompt_version}`]
  return [`$${run.cost_usd.toFixed(2)}`, steps, ...prompt].join(', ')
}

function LastDream({
  run,
  changes,
  tidies,
  onUndo,
  onUndoTidy,
}: {
  run: DreamRun
  changes: readonly Revision[]
  tidies: readonly DreamTidy[]
  onUndo: (r: Revision) => void
  onUndoTidy: (tidy: DreamTidy) => void
}) {
  const [open, setOpen] = useState(false)
  const report = run.report
  const line = `${STATE_WORDS[run.state]}, ${String(run.memory_changes)} memory ${run.memory_changes === 1 ? 'file' : 'files'} changed`
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="grid gap-1">
      <CollapsibleTrigger asChild>
        <Button variant="ghost" size="sm" className="justify-between" aria-label="Last dream">
          <span className="flex min-w-0 items-center gap-2">
            <Moon />
            <span className="truncate">{line}</span>
          </span>
          <ChevronDown className={open ? 'rotate-180' : ''} />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-2 px-2 pb-1">
        <p className="text-2xs">{report?.summary ?? run.reason ?? 'No report yet.'}</p>
        <DreamTidied lines={report?.tidied ?? []} tidies={tidies} onUndo={onUndoTidy} />
        <ReportList title="Remembered" items={report?.remembered ?? []} />
        <ReportList title="Found" items={report?.found ?? []} />
        {changes.length > 0 && <MemoryChanges changes={changes} onUndo={onUndo} />}
        <p className={CONSEQUENCE}>{dreamFooter(run)}</p>
      </CollapsibleContent>
    </Collapsible>
  )
}

function nightlyHint(nightly: { enabled: boolean; on: boolean } | null): string {
  if (nightly?.on === false) {
    return 'Left out of nightly dreams; switch on to include it'
  }
  return nightly?.enabled === true
    ? 'Dreams each night it has something new; switch off to leave it out'
    : 'Dreams each night once Dreaming is on in Settings, Lifecycle'
}

/** The agent's nightly switch, and the last dream's report with undo. */
export function DreamActions({ taskId, open }: { taskId: string; open: boolean }) {
  const { latest, changes, tidies, undo, undoTidy } = useDreams(taskId, open)
  const { nightly, switchTo } = useNightly(taskId, open)
  return (
    <div role="group" aria-label="Dreams" className="grid gap-1 border-b border-border pb-2">
      <div className="flex gap-2">
        <ToggleButton
          pressed={nightly?.on === true}
          disabled={nightly === null}
          onPressedChange={switchTo}
          icon={Moon}
          label="Nightly"
          hint={nightlyHint(nightly)}
        />
      </div>
      <p className={CONSEQUENCE}>
        Tidies its memory, unused subscriptions and workspace each night; each change can be undone
      </p>
      {latest !== null && (
        <LastDream run={latest} changes={changes} tidies={tidies} onUndo={undo} onUndoTidy={undoTidy} />
      )}
    </div>
  )
}
