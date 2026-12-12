import {
  compactedWithin,
  eventsOf,
  modelLabel,
  rowEvents,
  type EventOf,
  type TurnEdits,
  type WireRow,
} from '@seti/shared'
import { FoldVertical, Play, Terminal } from 'lucide-react'
import { useContext, type ComponentType, type ReactNode } from 'react'
import { CopyButton } from '@/components/CopyButton'
import { Hint } from '@/components/Hint'
import { compactFailure } from '@/lib/compacting'
import type { RefusalChange } from '@/lib/model-fallback'
import { usd } from '@/lib/money'
import { DOT, lastSegment, permissionLabel, plural, turnOutcome } from '@/lib/session-labels'
import { elapsedLabel } from '@/lib/time'
import { localCommandOutput } from '@/lib/transcript'
import { cn } from '@/lib/utils'
import { ModelFallbackNotice } from '@/panels/tasks/ModelFallbackNotice'
import { TurnEditsLine } from '@/panels/tasks/TurnEditsLine'
import { SessionServersContext } from '@/panels/tasks/session-servers'

export function Line({
  icon: Icon,
  error = false,
  action,
  children,
}: {
  icon: ComponentType<{ className?: string }>
  error?: boolean
  /** A button at the end of the line, which must not make the line taller. */
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex items-center gap-2 text-xs text-muted-foreground calm:gap-2.5 calm:text-ui',
        error && 'text-destructive',
      )}
    >
      <Icon className={cn('size-3.5 shrink-0', !error && 'calm:text-muted-foreground/70')} />
      <span className="min-w-0">{children}</span>
      {action !== undefined && <span className="contents calm:ml-auto calm:flex calm:shrink-0">{action}</span>}
    </div>
  )
}

const NONE = '-'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground/80">{label}</dt>
      <dd className="min-w-0 break-all text-foreground/80">{children}</dd>
    </>
  )
}

/** Everything the session start reported, for the expanded init line. */
function SessionFacts({ start, servers }: { start: EventOf<'session.started'>; servers: SessionServers }) {
  const errors = start.pluginErrors ?? []
  const plugins = start.plugins ?? []
  return (
    <dl className="mt-1 ml-5.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 bg-muted p-2 text-2xs">
      <Fact label="Session">
        <span className="font-mono">{start.sessionId}</span>
      </Fact>
      <Fact label="Model">{start.model}</Fact>
      {start.mode !== null && <Fact label="Permissions">{start.mode}</Fact>}
      <Fact label="Directory">
        <span className="font-mono">{start.cwd}</span>
      </Fact>
      <Fact label="MCP">
        {servers.length === 0
          ? NONE
          : servers.map((server) => (
              <span key={server.name} className="block">
                {server.name}{' '}
                <span className={cn(server.status === 'failed' && 'text-destructive')}>({server.status})</span>
              </span>
            ))}
      </Fact>
      {start.plugins !== undefined && (
        <Fact label="Plugins">
          {plugins.length === 0
            ? NONE
            : plugins.map((plugin) => (
                <Hint key={`${plugin.name}:${plugin.path}`} slow text={plugin.path}>
                  <span className="block">
                    {plugin.name}
                    {plugin.version !== undefined && <span className="text-muted-foreground"> {plugin.version}</span>}
                  </span>
                </Hint>
              ))}
        </Fact>
      )}
      {errors.length > 0 && (
        <Fact label="Failed">
          {errors.map((error) => (
            <span key={`${error.plugin}:${error.message}`} className="block text-destructive">
              {error.plugin}: {error.message}
            </span>
          ))}
        </Fact>
      )}
    </dl>
  )
}

type SessionServers = EventOf<'session.started'>['servers']

/** A session start, with the MCP servers a runtime reported after it as they now stand. */
function InitLine({ start, rowId }: { start: EventOf<'session.started'>; rowId: number }) {
  const servers = useContext(SessionServersContext).get(rowId) ?? start.servers
  const failed = start.pluginErrors?.length ?? 0
  const facts = [
    modelLabel(start.model),
    start.mode === null ? '' : permissionLabel(start.mode),
    lastSegment(start.cwd ?? ''),
    `${String(servers.length)} MCP`,
    start.plugins === undefined ? '' : plural(start.plugins.length, 'plugin'),
  ]
    .filter((fact) => fact !== '')
    .join(DOT)
  return (
    <details className="text-xs">
      <summary className="flex min-h-6 max-w-full cursor-pointer items-center gap-2 text-muted-foreground hover:text-foreground pointer-coarse:min-h-11">
        <Terminal className="size-3.5 shrink-0" aria-hidden />
        <span className="shrink-0">Session started</span>
        {failed > 0 && <span className="shrink-0 text-destructive">{plural(failed, 'plugin')} failed</span>}
        <Hint slow text={[start.model, start.mode, start.cwd].join('\n')}>
          <span className="min-w-0 truncate text-muted-foreground/80">{facts}</span>
        </Hint>
      </summary>
      <SessionFacts start={start} servers={servers} />
    </details>
  )
}

/** After the text, clear of the own-message nav; negative margins keep the line 16px tall. */
const TURN_COPY = 'shrink-0 -my-1 pointer-coarse:-my-3.5'

const kiloTokens = (tokens: number) => `${(tokens / 1000).toFixed(1)}k`

/** The turn's cost; an estimate also shows the tokens it comes from. */
function costParts(end: EventOf<'turn.ended'>): string[] {
  if (end.costUsd === undefined) {
    return []
  }
  if (end.costEstimated !== true || end.usage === undefined) {
    return [usd(end.costUsd)]
  }
  const tokens = end.usage.input + end.usage.output
  return [`${kiloTokens(tokens)} tokens`, `${usd(end.costUsd)} estimated`]
}

/** The turn-done mark, which takes the agent's colour in its view. */
function TurnMark({ className }: { className?: string }) {
  return <Play data-turn-mark="" className={className} />
}

function ResultLine({
  end,
  interrupted,
  reply,
}: {
  end: EventOf<'turn.ended'>
  interrupted: boolean
  /** The turn's reply, which the line offers to copy. */
  reply: string | undefined
}) {
  const text = [
    turnOutcome(end, interrupted),
    plural(end.steps ?? 0, 'step'),
    elapsedLabel(end.durationMs ?? 0),
    ...costParts(end),
  ].join(DOT)
  return (
    <Line
      icon={TurnMark}
      error={end.status === 'error' && !interrupted}
      action={reply !== undefined && <CopyButton text={reply} label="Copy reply" className={TURN_COPY} />}
    >
      {text}
    </Line>
  )
}

function CompactLine({ compaction }: { compaction: EventOf<'compaction'> }) {
  const { trigger, before = 0, after, durationMs: took } = compaction
  const text = [
    (trigger === 'auto' ? 'Compacted automatically' : 'Compacted') + compactedWithin(compaction.window, before),
    after === undefined
      ? `${kiloTokens(before)} tokens before`
      : `${kiloTokens(before)} \u2192 ${kiloTokens(after)} tokens`,
    ...(took === undefined ? [] : [elapsedLabel(took)]),
  ].join(DOT)
  return <Line icon={FoldVertical}>{text}</Line>
}

/** The line a runtime row that is not the agent's output shows, or `children` when it shows none. */
export function RuntimeLine({
  row,
  taskId,
  interrupted,
  reply,
  edits,
  children,
}: {
  row: WireRow
  taskId: string
  interrupted: boolean
  reply: string | undefined
  /** What the turn this row ends edited, shown before its end. */
  edits: TurnEdits | undefined
  children: ReactNode
}) {
  const events = rowEvents(row)
  const [start] = eventsOf(events, 'session.started')
  if (start !== undefined) {
    return <InitLine start={start} rowId={row.id} />
  }
  const [end] = eventsOf(events, 'turn.ended')
  if (end !== undefined) {
    return (
      <>
        {edits !== undefined && <TurnEditsLine edits={edits} />}
        <ResultLine end={end} interrupted={interrupted} reply={reply} />
      </>
    )
  }
  const done = eventsOf(events, 'compaction').find((event) => event.phase === 'done')
  if (done !== undefined) {
    return <CompactLine compaction={done} />
  }
  const fallback = eventsOf(events, 'model.changed').find(
    (event): event is RefusalChange => event.refusal !== undefined,
  )
  if (fallback !== undefined) {
    return <ModelFallbackNotice taskId={taskId} change={fallback} />
  }
  const failure = compactFailure(row)
  if (failure !== null) {
    return (
      <Line icon={FoldVertical} error>
        compaction failed: {failure}
      </Line>
    )
  }
  const local = localCommandOutput(row)
  if (local === null) {
    return <>{children}</>
  }
  return (
    <Line icon={Terminal}>
      <span className="font-mono whitespace-pre-wrap">{local === '' ? 'command done' : local}</span>
    </Line>
  )
}
