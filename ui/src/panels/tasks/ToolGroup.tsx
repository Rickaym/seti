import type { WireRow } from '@seti/shared'
import { ShieldAlert, X } from 'lucide-react'
import { memo, useContext, useMemo, useState, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { Reveal } from '@/components/motion/Reveal'
import { FindFocusContext } from '@/hooks/useFindMarks'
import { liveSentence, shellPurpose } from '@/lib/tool-sentence'
import { durationOf, groupLabel, kindTallies, refusals, tallyTitle, toolKind, toolSummary } from '@/lib/tool-summary'
import { resultText, rowCalls, type BackgroundStatus, type ToolResultRef, type ToolUseBlock } from '@/lib/transcript'
import { cn } from '@/lib/utils'
import { OutwardMark, RunningFor, Spinner, ToolKindIcon } from '@/panels/tasks/ToolCall'
import { CALM_DETAIL, CALM_ROW } from '@/panels/tasks/calm-classes'

interface GroupCall {
  block: ToolUseBlock
  at: string
  outward: boolean
}

function groupCalls(rows: readonly WireRow[]): GroupCall[] {
  return rows.flatMap((row) => {
    const outward = new Set(row.outward)
    return rowCalls(row).map((block) => ({ block, at: row.created_at, outward: outward.has(block.callId) }))
  })
}

/** The icon of the group's first kind of call, its tally in the hint. */
function KindIcon({
  calls,
  results,
}: {
  calls: readonly GroupCall[]
  results: readonly (ToolResultRef | undefined)[]
}) {
  const [tally] = kindTallies(calls.map((call, n) => ({ call: call.block, failed: results[n]?.failed === true })))
  return (
    <span aria-hidden className="flex shrink-0 items-center gap-1 text-muted-foreground/70">
      {tally !== undefined && (
        <Hint text={tallyTitle(tally)}>
          <span
            data-testid="tool-group-kind"
            data-kind={tally.kind}
            className={cn('flex', tally.failed > 0 && 'text-destructive')}
          >
            <ToolKindIcon kind={tally.kind} className="size-3.5" />
          </span>
        </Hint>
      )}
    </span>
  )
}

/** The group's latest call: a shell call's own sentence in plain text, else its summary in mono. */
function LastCall({ block }: { block: ToolUseBlock }) {
  const purpose = shellPurpose(block)
  return (
    <span
      className={cn('min-w-0 flex-1 truncate', CALM_DETAIL, purpose !== undefined && 'font-sans')}
      data-testid="tool-group-last"
    >
      {purpose ?? toolSummary(block)}
    </span>
  )
}

interface ToolGroupProps {
  rows: readonly WireRow[]
  /** Results of the group's calls, in call order. */
  results: readonly (ToolResultRef | undefined)[]
  /** Background processes the group's calls started, in call order. */
  background: readonly (BackgroundStatus | undefined)[]
  /** The task is running, so a call without a result is still going. */
  running: boolean
  renderRow: (row: WireRow) => ReactNode
}

/** What needs a look inside a folded group: outward calls, sandbox refusals and failures. */
function GroupMarks({ outward, refused, failed }: { outward: number; refused: readonly string[]; failed: number }) {
  return (
    <>
      {outward > 0 && <OutwardMark count={outward} />}
      {refused.length > 0 && (
        <Hint text={refused.join('\n')}>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground" data-testid="tool-group-blocked">
            <ShieldAlert aria-hidden className="size-3.5" />
            {refused.length}
            <span className="max-sm:hidden">blocked</span>
          </span>
        </Hint>
      )}
      {failed > 0 && (
        <span className="flex shrink-0 items-center gap-1 text-destructive" data-testid="tool-group-failed">
          <X aria-hidden className="size-3.5" />
          {failed}
          <span className="max-sm:hidden">failed</span>
        </span>
      )}
    </>
  )
}

/** Whether find stepped to a message inside the group: one of its rows or one of its results. */
function holds(rows: readonly WireRow[], results: ToolGroupProps['results'], id: number | null): boolean {
  return id !== null && (rows.some((row) => row.id === id) || results.some((result) => result?.rowId === id))
}

/** A running group's line: only what its current call does, in plain words, and for how long. */
function LiveLine({ call }: { call: GroupCall }) {
  const sentence = liveSentence(call.block)
  return (
    <>
      <ToolKindIcon kind={toolKind(call.block)} className="size-3.5 text-muted-foreground/70" />
      <Hint slow text={sentence}>
        <span className="min-w-0 flex-1 truncate font-medium text-foreground" data-testid="tool-group-last">
          {sentence}
        </span>
      </Hint>
      <span
        className="flex shrink-0 items-center gap-1 text-muted-foreground tabular-nums"
        data-testid="tool-group-running"
      >
        <Spinner />
        <RunningFor since={call.at} />
      </span>
    </>
  )
}

interface DoneProps {
  calls: readonly GroupCall[]
  results: ToolGroupProps['results']
  refused: readonly string[]
  watching: boolean
}

/** A finished group's line: what its calls did in counts, its latest call, marks and duration. */
function DoneLine({ calls, results, refused, watching }: DoneProps) {
  const label = useMemo(() => groupLabel(calls.map((call) => call.block)), [calls])
  const failed = results.filter((result) => result?.failed === true).length
  const [first, last] = [calls[0], calls.at(-1)]
  const lastResult = results.findLast((result) => result !== undefined)
  const took = first === undefined ? null : durationOf(first.at, lastResult?.at)
  return (
    <>
      <KindIcon calls={calls} results={results} />
      <Hint slow text={label}>
        <span
          className={cn('min-w-0 truncate font-medium text-foreground', failed > 0 && 'text-destructive')}
          data-testid="tool-group-label"
        >
          {label}
        </span>
      </Hint>
      {last !== undefined && <LastCall block={last.block} />}
      <GroupMarks outward={calls.filter((call) => call.outward).length} refused={refused} failed={failed} />
      <span className="flex shrink-0 items-center gap-1 text-muted-foreground tabular-nums">
        {watching && <Spinner />}
        {took}
      </span>
    </>
  )
}

/** A run of tool calls on one line; opening it lists each call as its own compact row. */
function ToolGroupView({ rows, results, background, running, renderRow }: ToolGroupProps) {
  const [expanded, setExpanded] = useState(false)
  const focusId = useContext(FindFocusContext)
  const open = expanded || holds(rows, results, focusId)
  const calls = useMemo(() => groupCalls(rows), [rows])
  const refused = useMemo(
    () => results.flatMap((result) => (result === undefined ? [] : refusals(resultText(result)))),
    [results],
  )
  const live = running ? calls.find((_, n) => results[n] === undefined) : undefined
  const failed = results.some((result) => result?.failed === true)
  return (
    <div
      data-tool-group=""
      data-testid="tool-group"
      data-message-rows={rows.map((row) => row.id).join(' ')}
      data-starts="tool"
      data-ends="tool"
      className={cn(
        'border-border border-l-0 bg-transparent text-ui',
        (failed || refused.length > 0) && 'border-destructive',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        data-tool-line=""
        className={cn('flex items-center py-1 text-left', CALM_ROW)}
        onClick={() => {
          setExpanded(!open)
        }}
      >
        {live === undefined ? (
          <DoneLine
            calls={calls}
            results={results}
            refused={refused}
            watching={background.some((status) => status === 'running')}
          />
        ) : (
          <LiveLine call={live} />
        )}
      </button>
      <Reveal open={open} className="border-border calm-turns space-y-0 border-t-0 bg-transparent py-0 pl-6">
        {rows.map(renderRow)}
      </Reveal>
    </div>
  )
}

const sameItems = <T,>(a: readonly T[], b: readonly T[]) =>
  a.length === b.length && a.every((item, index) => item === b[index])

/** Finished groups skip re-rendering while the stream appends rows after them. */
export const ToolGroup = memo(
  ToolGroupView,
  (a, b) =>
    a.running === b.running &&
    sameItems(a.rows, b.rows) &&
    sameItems(a.results, b.results) &&
    sameItems(a.background, b.background),
)
