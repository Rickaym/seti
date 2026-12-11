import {
  defineMod,
  type Disposer,
  type DreamLog,
  type DreamLogNight,
  type DreamLogRun,
  type DreamNowResult,
  type DreamUndoItem,
  type UiModApi,
} from '@seti/mod-api'
import { ChevronRight, Moon, Sparkles, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  bytesText,
  cloneLine,
  cloneOwner,
  dollars,
  nightLine,
  runLine,
  signed,
  signedBytes,
  tokens,
  undoDone,
  undoLabel,
} from './format.js'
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
    <div className="min-w-0 rounded-md border border-border p-2 calm:rounded-[14px] calm:bg-card calm:px-3.5 calm:py-3">
      <p className="text-2xs text-muted-foreground calm:text-xs">{label}</p>
      <p className="text-base font-semibold tabular-nums calm:mt-0.5 calm:font-prose calm:text-[1.375rem] calm:leading-tight calm:font-medium">
        {value}
      </p>
      <p className="text-2xs break-words text-muted-foreground calm:mt-1 calm:leading-snug">{detail}</p>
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
    <section aria-label="Results" className="grid grid-cols-2 gap-2 calm:gap-3 md:calm:grid-cols-4">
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
      <figcaption className="flex justify-between text-2xs text-muted-foreground">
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
          return (
            <rect
              key={i}
              x={i * 4}
              y={20 - height}
              width={3}
              height={height}
              className="fill-primary calm:fill-muted-foreground"
            />
          )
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
      className="grid gap-2 calm:grid-cols-2 calm:gap-3 calm:rounded-[14px] calm:border calm:border-border calm:bg-card calm:px-3.5 calm:py-3 max-md:calm:grid-cols-1"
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
    return <span className="text-2xs text-muted-foreground">{`${item.label}: ${undoDone(item)}`}</span>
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
    <li className="grid gap-1 border-b border-border py-2 text-xs calm:border-t calm:border-b-0 calm:px-4 calm:py-2 calm:text-[0.8125rem]">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0">
          <span className="font-medium">{run.title}</span>
          <span className="block break-words text-muted-foreground calm:text-xs">{runLine(run)}</span>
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
    <details
      open={open}
      className="border-b border-border calm:overflow-hidden calm:rounded-[16px] calm:border calm:bg-card"
    >
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm calm:px-4">
        <Moon aria-hidden className="hidden size-4 shrink-0 text-muted-foreground calm:block" />
        <span className="font-medium tabular-nums calm:font-semibold">{night.night}</span>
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
            <li
              key={line.task_id ?? ''}
              className="border-b border-border py-2 text-xs calm:border-t calm:border-b-0 calm:px-4 calm:text-[0.8125rem]"
            >
              <span className="font-medium">{cloneOwner(line)}</span>
              <span className="block break-words text-muted-foreground">{cloneLine(line)}</span>
            </li>
          ))}
        </ul>
      )}
      {left !== '' && (
        <p className="py-1 text-2xs text-muted-foreground calm:border-t calm:border-border calm:px-4 calm:py-2">
          {left}
        </p>
      )}
    </details>
  )
}

function Log({ api, log, onChange }: { api: UiModApi; log: DreamLog; onChange: () => void }) {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Last {String(log.days)} days: {String(log.totals.dreams)} dreams, {String(log.totals.skipped)} skipped
      </p>
      <Results log={log} />
      <Trend nights={log.nights} />
      <section aria-label="Nights" className="calm:flex calm:flex-col calm:gap-3">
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
