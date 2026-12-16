import {
  defineMod,
  type Disposer,
  type DreamLog,
  type DreamLogNight,
  type DreamLogRun,
  type DreamNowResult,
  type DreamUndoItem,
  type NoteCleanupResult,
  type NoteCleanups,
  type UiModApi,
} from '@seti/mod-api'
import { ChevronRight, Eraser, Moon, Sparkles, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  bytesText,
  cleanedText,
  cleanupLine,
  cloneLine,
  cloneOwner,
  dollars,
  nightLine,
  pendingText,
  runLine,
  signed,
  signedBytes,
  tokens,
  undoDone,
  undoLabel,
} from './format.js'
import { FrictionSection } from './friction.js'
import manifest from './seti-mod.json' with { type: 'json' }

const SHOWN_POLL_MS = 30_000

const SKIP_WORDS: Record<string, string> = {
  nothing_new: 'nothing new',
  opted_out: 'switched out',
  not_sandboxed: 'not sandboxed',
  no_memory: 'no memory folder',
}

/** One measured result over the log's days: a figure and what it is made of. */
function Result({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="min-w-0 border border-border rounded-[14px] bg-card px-3.5 py-3">
      <p className="text-muted-foreground text-meta">{label}</p>
      <p className="tabular-nums mt-0.5 font-prose text-heading font-medium">{value}</p>
      <p className="text-meta break-words text-muted-foreground mt-1 leading-snug">{detail}</p>
    </div>
  )
}

/** What dreams measurably did over the log's days, never what a dream said it did. */
function Results({ log }: { log: DreamLog }) {
  const t = log.totals
  const freed = t.freed.rebuildable + t.freed.clone + t.freed.trash
  const perNight = t.nights === 0 ? 0 : t.cost_usd / t.nights
  const perGb = t.cost_per_gb === null ? '' : `, ${dollars(t.cost_per_gb)} per GB freed`
  return (
    <section aria-label="Results" className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Result
        label="Freed"
        value={bytesText(freed)}
        detail={`rebuildable ${bytesText(t.freed.rebuildable)}, clones ${bytesText(t.freed.clone)} (${String(t.clones_removed)} removed, ${String(t.clones_slimmed)} slimmed), trash ${bytesText(t.freed.trash)}`}
      />
      <Result label="Cost" value={dollars(t.cost_usd)} detail={`${dollars(perNight)} a night${perGb}`} />
      <Result
        label="Memory"
        value={signedBytes(t.memory_bytes)}
        detail={`index ${signed(t.index_lines)} lines, ${String(t.memory_changes)} files changed`}
      />
      <Result
        label="Loaded"
        value={`${signed(tokens(t.loaded_bytes))} tokens`}
        detail={`about, of the index every session loads; ${String(t.unsubscribed)} subscriptions removed`}
      />
    </section>
  )
}

/** Bars of one figure per night, oldest on the left, scaled to the largest. */
function Bars({ label, values, text }: { label: string; values: number[]; text: (value: number) => string }) {
  const top = Math.max(...values, 0)
  return (
    <figure className="grid gap-1">
      <figcaption className="flex justify-between text-meta text-muted-foreground">
        <span>{label}</span>
        <span>peak {text(top)}</span>
      </figcaption>
      <svg
        role="img"
        aria-label={`${label} per night`}
        viewBox={`0 0 ${String(values.length * 4)} 20`}
        preserveAspectRatio="none"
        className="h-6 w-full"
      >
        {values.map((value, i) => {
          const height = top === 0 || value === 0 ? 0 : Math.max(1, (value / top) * 20)
          return <rect key={i} x={i * 4} y={20 - height} width={3} height={height} className="fill-muted-foreground" />
        })}
      </svg>
    </figure>
  )
}

function Trend({ nights }: { nights: DreamLogNight[] }) {
  const oldest = nights.toReversed()
  if (oldest.length < 2) {
    return null
  }
  return (
    <section
      aria-label="Trend"
      className="grid grid-cols-2 gap-3 rounded-[14px] border border-border bg-card px-3.5 py-3 max-md:grid-cols-1"
    >
      <Bars
        label="Freed"
        values={oldest.map((n) => n.freed.rebuildable + n.freed.clone + n.freed.trash)}
        text={bytesText}
      />
      <Bars label="Cost" values={oldest.map((n) => n.cost_usd)} text={dollars} />
    </section>
  )
}

function UndoButton({ api, item, onDone }: { api: UiModApi; item: DreamUndoItem; onDone: () => void }) {
  const { Button, Hint } = api.kit
  if (item.state !== 'open') {
    return <span className="text-meta text-muted-foreground">{`${item.label}: ${undoDone(item)}`}</span>
  }
  return (
    <Hint text={undoLabel(item)}>
      <Button
        size="sm"
        variant="outline"
        aria-label={undoLabel(item)}
        onClick={() => {
          api.dreams.undo(item).then(onDone, (e: unknown) => {
            api.kit.fail('Undo did not apply', api.kit.errorText(e))
          })
        }}
      >
        <Undo2 />
        <span className="max-w-40 truncate">{item.label.split('/').pop() ?? item.label}</span>
      </Button>
    </Hint>
  )
}

function RunRow({ api, run, onChange }: { api: UiModApi; run: DreamLogRun; onChange: () => void }) {
  const { Button } = api.kit
  return (
    <li className="grid gap-1 border-border border-t border-b-0 px-4 py-2 text-ui">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="font-medium">{run.title}</span>
          <span className="block break-words text-muted-foreground text-xs">{runLine(run)}</span>
        </span>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Open ${run.title}`}
          onClick={() => {
            api.agents.open(run.task_id)
          }}
        >
          <ChevronRight />
        </Button>
      </div>
      {run.undo.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {run.undo.map((item) => (
            <UndoButton key={`${item.kind}-${String(item.id)}`} api={api} item={item} onDone={onChange} />
          ))}
        </div>
      )}
    </li>
  )
}

function skippedText(skipped: Record<string, number>): string {
  const parts = Object.entries(skipped).map(([reason, n]) => `${String(n)} ${SKIP_WORDS[reason] ?? reason}`)
  return parts.length === 0 ? '' : `Left out when planned: ${parts.join(', ')}`
}

interface NightProps {
  api: UiModApi
  night: DreamLogNight
  open: boolean
  onChange: () => void
}

function Night({ api, night, open, onChange }: NightProps) {
  const left = skippedText(night.skipped)
  return (
    <details open={open} className="border-border overflow-hidden rounded-[16px] border bg-card">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm px-4">
        <Moon aria-hidden className="size-4 shrink-0 text-muted-foreground block" />
        <span className="tabular-nums font-semibold">{night.night}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{nightLine(night)}</span>
      </summary>
      <ul aria-label={`Dreams of ${night.night}`} className="grid">
        {night.runs.map((run) => (
          <RunRow key={run.id} api={api} run={run} onChange={onChange} />
        ))}
      </ul>
      {night.clones.length > 0 && (
        <ul aria-label={`Clones of ${night.night}`} className="grid">
          {night.clones.map((line) => (
            <li key={line.task_id ?? ''} className="border-border py-2 border-t border-b-0 px-4 text-ui">
              <span className="font-medium">{cloneOwner(line)}</span>
              <span className="block break-words text-muted-foreground">{cloneLine(line)}</span>
            </li>
          ))}
        </ul>
      )}
      {left !== '' && <p className="text-meta text-muted-foreground border-t border-border px-4 py-2">{left}</p>}
    </details>
  )
}

/** The one clean-up of sensitive lines dreams wrote before Seti kept them out, with its Undo. */
function Notes({ api, notes, onChange }: { api: UiModApi; notes: NoteCleanups; onChange: () => void }) {
  const { Button } = api.kit
  const [result, setResult] = useState<NoteCleanupResult | null>(null)
  const [running, setRunning] = useState(false)
  if (notes.pending === 0 && notes.done.length === 0 && result === null) {
    return null
  }
  const clean = () => {
    setRunning(true)
    api.dreams
      .cleanNotes()
      .then(
        (done) => {
          setResult(done)
          onChange()
        },
        (e: unknown) => {
          api.kit.fail('Clean notes did not run', api.kit.errorText(e))
        },
      )
      .finally(() => {
        setRunning(false)
      })
  }
  return (
    <section aria-label="Notes" className="grid gap-2 rounded-[14px] border border-border bg-card px-3.5 py-3">
      {notes.pending > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 flex-1 text-meta text-muted-foreground">{pendingText(notes.pending)}</p>
          <Button size="sm" variant="outline" onClick={clean} disabled={running}>
            <Eraser />
            Clean notes
          </Button>
        </div>
      )}
      {result !== null && <p className="text-meta text-muted-foreground">{cleanedText(result)}</p>}
      {notes.done.length > 0 && (
        <ul aria-label="Cleaned notes" className="grid">
          {notes.done.map((row) => (
            <li
              key={row.task_id}
              className="grid gap-1 border-border border-t border-b-0 py-2 text-ui first:border-t-0"
            >
              <span className="min-w-0">
                <span className="font-medium">{row.title}</span>
                <span className="block break-words text-muted-foreground text-xs">{cleanupLine(row)}</span>
              </span>
              {row.undo.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {row.undo.map((item) => (
                    <UndoButton key={item.id} api={api} item={item} onDone={onChange} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Log({ api, log, onChange }: { api: UiModApi; log: DreamLog; onChange: () => void }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Last {String(log.days)} days: {String(log.totals.dreams)} dreams, {String(log.totals.skipped)} skipped
      </p>
      <Results log={log} />
      <Notes api={api} notes={log.notes} onChange={onChange} />
      <Trend nights={log.nights} />
      <FrictionSection api={api} />
      <section aria-label="Nights" className="flex flex-col gap-3">
        {log.nights.length === 0 && <p className="text-muted-foreground">No dreams in these days.</p>}
        {log.nights.map((night, i) => (
          <Night key={night.night} api={api} night={night} open={i === 0} onChange={onChange} />
        ))}
      </section>
    </>
  )
}

const dreamsView = (api: UiModApi) =>
  function DreamsView() {
    const { Button, Hint, Page } = api.kit
    const [log, setLog] = useState<DreamLog | null>(null)
    const [started, setStarted] = useState<DreamNowResult | null>(null)
    const load = useCallback(() => {
      api.request<DreamLog>('GET', '/log').then(setLog, (e: unknown) => {
        api.kit.fail('Could not read the dream log', api.kit.errorText(e))
      })
    }, [])
    useEffect(load, [load, started])
    const dreamNow = () => {
      api.dreams.now().then(setStarted, (e: unknown) => {
        api.kit.fail('Dream now did not start', api.kit.errorText(e))
      })
    }
    return (
      <Page
        title="Dreams"
        icon={Moon}
        actions={
          <Hint text="One dream of each agent that may dream, one after another">
            <Button size="sm" variant="outline" onClick={dreamNow}>
              <Sparkles />
              Dream now
            </Button>
          </Hint>
        }
      >
        {started !== null && (
          <p className="text-xs text-muted-foreground">Dreaming {String(started.queued)} agents, one after another.</p>
        )}
        {log !== null && <Log api={api} log={log} onChange={load} />}
      </Page>
    )
  }

/**
 * The Dreams view: one log of every night across all agents, what dreams measurably freed,
 * tidied and cost, and Undo for each change. Its sidebar entry shows only while Dreaming is on
 * or once a dream has run.
 */
export const dreamingUi = defineMod({
  manifest,
  ui: (api) => {
    const shown = api.poll<{ shown: boolean }>('/shown', SHOWN_POLL_MS)
    const view = dreamsView(api)
    let section: Disposer | null = null
    const follow = () => {
      const on = shown.getSnapshot().data?.shown === true
      if (on && section === null) {
        section = api.registerSection({ id: 'dreams', icon: Moon, view })
      } else if (!on && section !== null) {
        section()
        section = null
      }
    }
    api.onDispose(shown.subscribe(follow))
  },
})
