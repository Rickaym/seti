import {
  defineMod,
  type Disposer,
  type DreamNight,
  type DreamNowResult,
  type DreamRun,
  type UiModApi,
} from '@seti/mod-api'
import { ChevronLeft, ChevronRight, Moon, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import manifest from './seti-mod.json' with { type: 'json' }

const SHOWN_POLL_MS = 30_000

const SKIP_WORDS: Record<string, string> = {
  nothing_new: 'nothing new',
  opted_out: 'switched out',
  not_sandboxed: 'not sandboxed',
  no_memory: 'no memory folder',
}

const shift = (night: string, days: number) =>
  new Date(Date.parse(`${night}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

const dreamt = (run: DreamRun) => run.state === 'done' || run.state === 'stopped'

/** One row per agent that dreamt: what it tidied and remembered, its cost, and its report. */
function Agents({ api, runs }: { api: UiModApi; runs: DreamRun[] }) {
  const { Button } = api.kit
  const shown = runs.filter((run) => dreamt(run) || run.state === 'failed' || run.state === 'cut')
  if (shown.length === 0) {
    return null
  }
  return (
    <section aria-label="Agents" className="space-y-1">
      <h2 className="text-xs font-semibold">Agents</h2>
      {shown.map((run) => (
        <div key={run.id} className="flex items-center justify-between gap-2 border-b border-border py-1 text-xs">
          <span className="min-w-0">
            {run.report?.summary ?? run.reason ?? run.state}
            <span className="block text-muted-foreground">
              Tidied {String(run.report?.tidied.length ?? 0)}, remembered {String(run.report?.remembered.length ?? 0)},
              ${run.cost_usd.toFixed(2)}
            </span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              api.agents.open(run.task_id)
            }}
          >
            Open
          </Button>
        </div>
      ))}
    </section>
  )
}

function skippedLine(night: DreamNight): string {
  const counts: Record<string, number> = { ...night.skipped }
  for (const run of night.runs.filter((r) => r.state === 'skipped')) {
    const reason = run.reason?.replace(/\.$/, '') ?? 'skipped'
    counts[reason] = (counts[reason] ?? 0) + 1
  }
  const parts = Object.entries(counts).map(([reason, n]) => `${String(n)} ${SKIP_WORDS[reason] ?? reason}`)
  return parts.length === 0 ? '' : `Skipped: ${parts.join(', ')}`
}

const dreamsView = (api: UiModApi) =>
  function DreamsView() {
    const { Button } = api.kit
    const [asked, setAsked] = useState<string | undefined>(undefined)
    const [night, setNight] = useState<DreamNight | null | undefined>(undefined)
    const [started, setStarted] = useState<DreamNowResult | null>(null)
    useEffect(() => {
      const query = asked === undefined ? '' : `?night=${asked}`
      api.request<DreamNight | null>('GET', `/night${query}`).then(setNight, (e: unknown) => {
        api.kit.fail('Could not read the dreams', api.kit.errorText(e))
      })
    }, [asked, started])
    const dreamNow = () => {
      api.request<DreamNowResult>('POST', '/now').then(setStarted, (e: unknown) => {
        api.kit.fail('Dream now did not start', api.kit.errorText(e))
      })
    }
    const current = night?.night ?? asked
    return (
      <div className="mx-auto max-w-2xl space-y-4 p-4 text-sm">
        <header className="flex items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Moon className="size-4" />
            Dreams
          </h1>
          <Button
            size="sm"
            variant="outline"
            title="One dream of each agent that may dream, one after another"
            onClick={dreamNow}
          >
            <Sparkles />
            Dream now
          </Button>
          {current !== undefined && (
            <span className="flex items-center gap-1">
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Night before"
                onClick={() => {
                  setAsked(shift(current, -1))
                }}
              >
                <ChevronLeft />
              </Button>
              <span className="text-xs tabular-nums">{current}</span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Night after"
                onClick={() => {
                  setAsked(shift(current, 1))
                }}
              >
                <ChevronRight />
              </Button>
            </span>
          )}
        </header>
        {night === null && (
          <p className="text-muted-foreground">No dreams this night. Dreaming starts in Settings, Lifecycle.</p>
        )}
        {night?.state === 'missed' && <p className="text-muted-foreground">Seti was down for the whole window.</p>}
        {started !== null && (
          <p role="status" className="text-xs text-muted-foreground">
            Dreaming {String(started.queued)} agents, one after another.
          </p>
        )}
        {night !== null && night !== undefined && (
          <>
            <Agents api={api} runs={night.runs} />
            <p className="text-xs text-muted-foreground">{skippedLine(night)}</p>
          </>
        )}
      </div>
    )
  }

/**
 * The Dreams view: each agent's dream of a night, who was left out, and Dream now. Its
 * sidebar entry shows only while Dreaming is on or once a dream has run.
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
