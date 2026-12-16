import type { FrictionAgent, FrictionFleetPattern, FrictionLedger, FrictionPattern, UiModApi } from '@seti/mod-api'
import { Activity, ArrowUpRight, Users } from 'lucide-react'
import { useEffect, useState } from 'react'
import { agentLine, builtText, findWord, fleetLine, patternLine, recordLabel } from './friction-format.js'

const BUILD_POLL_MS = 2000

/** Occurrences per day, oldest on the left, as small bars scaled to the busiest day. */
function Trend({ label, values }: { label: string; values: readonly number[] }) {
  const top = Math.max(...values, 0)
  return (
    <svg
      role="img"
      aria-label={`${label} per day`}
      viewBox={`0 0 ${String(values.length * 3)} 10`}
      preserveAspectRatio="none"
      className="h-3 w-16 shrink-0"
    >
      {values.map((value, i) => {
        const height = top === 0 || value === 0 ? 0 : Math.max(1, (value / top) * 10)
        return <rect key={i} x={i * 3} y={10 - height} width={2} height={height} className="fill-muted-foreground" />
      })}
    </svg>
  )
}

function Head({
  api,
  label,
  line,
  trend,
  repeats,
}: {
  api: UiModApi
  label: string
  line: string
  trend: readonly number[]
  repeats: boolean
}) {
  const { Tag } = api.kit
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <span className="min-w-0 flex-1">
        <span className="block break-words">{label}</span>
        <span className="block text-meta text-muted-foreground">{line}</span>
      </span>
      {repeats && <Tag tone="muted">Repeats</Tag>}
      <Trend label={label} values={trend} />
    </span>
  )
}

/** One pattern of one agent, opening the transcript records that show it. */
function PatternRow({ api, taskId, pattern }: { api: UiModApi; taskId: string; pattern: FrictionPattern }) {
  const { Button } = api.kit
  return (
    <li className="border-border border-t">
      <details>
        <summary className="flex min-h-11 cursor-pointer items-center px-4 py-2 text-ui">
          <Head
            api={api}
            label={pattern.label}
            line={patternLine(pattern)}
            trend={pattern.trend}
            repeats={pattern.case}
          />
        </summary>
        <ul aria-label={`Records of ${pattern.label}`} className="flex flex-wrap gap-1 px-4 pb-2">
          {pattern.refs.map((ref) => (
            <li key={ref.id}>
              <Button
                size="sm"
                variant="outline"
                aria-label={`Open the record of ${recordLabel(ref)}`}
                onClick={() => {
                  api.agents.open(taskId, { message: ref.id, find: findWord(pattern) })
                }}
              >
                <ArrowUpRight />
                {recordLabel(ref)}
              </Button>
            </li>
          ))}
        </ul>
      </details>
    </li>
  )
}

function AgentCard({ api, agent }: { api: UiModApi; agent: FrictionAgent }) {
  return (
    <details className="border-border overflow-hidden rounded-[16px] border bg-card">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm">
        <Activity aria-hidden className="block size-4 shrink-0 text-muted-foreground" />
        <span className="font-semibold">{agent.title}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{agentLine(agent)}</span>
      </summary>
      <ul aria-label={`Friction of ${agent.title}`} className="grid">
        {agent.patterns.map((pattern) => (
          <PatternRow key={pattern.label} api={api} taskId={agent.task_id} pattern={pattern} />
        ))}
      </ul>
    </details>
  )
}

function FleetCard({ api, fleet }: { api: UiModApi; fleet: readonly FrictionFleetPattern[] }) {
  return (
    <details open className="border-border overflow-hidden rounded-[16px] border bg-card">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 text-sm">
        <Users aria-hidden className="block size-4 shrink-0 text-muted-foreground" />
        <span className="font-semibold">Fleet</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">counts across agents, no records</span>
      </summary>
      <ul aria-label="Fleet friction" className="grid">
        {fleet.map((pattern) => (
          <li key={pattern.label} className="border-border flex min-h-11 items-center border-t px-4 py-2 text-ui">
            <Head
              api={api}
              label={pattern.label}
              line={fleetLine(pattern)}
              trend={pattern.trend}
              repeats={pattern.case}
            />
          </li>
        ))}
      </ul>
    </details>
  )
}

/**
 * Friction on the Dreams view: the fleet's signatures by agents, then each agent's top patterns,
 * each opening the transcript records that show it. Counts and structured fields only.
 */
export function FrictionSection({ api }: { api: UiModApi }) {
  const [ledger, setLedger] = useState<FrictionLedger | null>(null)
  const building = ledger?.building === true
  useEffect(() => {
    const load = () => {
      api.request<FrictionLedger>('GET', '/friction').then(setLedger, (e: unknown) => {
        api.kit.fail('Could not read the friction ledger', api.kit.errorText(e))
      })
    }
    if (ledger === null) {
      load()
      return undefined
    }
    if (!building) {
      return undefined
    }
    const timer = setTimeout(load, BUILD_POLL_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [api, ledger, building])
  if (ledger === null) {
    return null
  }
  const empty = ledger.fleet.length === 0 && ledger.agents.length === 0
  return (
    <section aria-label="Friction" className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">
        Friction, last {String(ledger.days)} days
        {builtText(ledger)}
      </p>
      {empty && <p className="text-muted-foreground">No friction in these days.</p>}
      {ledger.fleet.length > 0 && <FleetCard api={api} fleet={ledger.fleet} />}
      {ledger.agents.map((agent) => (
        <AgentCard key={agent.task_id} api={api} agent={agent} />
      ))}
    </section>
  )
}
