import {
  Activity,
  AlertTriangle,
  Bot,
  Check,
  ChevronRight,
  FilePen,
  FileText,
  Globe,
  ListTodo,
  Loader2,
  Plug,
  Search,
  ShieldAlert,
  SquareTerminal,
  Wrench,
  X,
  type LucideIcon,
} from 'lucide-react'
import { type ReactElement, type ReactNode } from 'react'
import { Hint } from '@/components/Hint'
import { useCalmLayout } from '@/components/theme/layout'
import { useNow } from '@/hooks/useNow'
import { useSlackSummary } from '@/lib/slack-names'
import { elapsedLabel } from '@/lib/time'
import { toolSentence } from '@/lib/tool-sentence'
import {
  commandLine,
  durationOf,
  exitCode,
  refusals,
  toolKind,
  toolName,
  toolSummary,
  type ToolKind,
} from '@/lib/tool-summary'
import {
  fullInputText,
  fullResultText,
  resultText,
  type BackgroundStatus,
  type ToolResultRef,
  type ToolUseBlock,
} from '@/lib/transcript'
import { cn } from '@/lib/utils'
import { ToolFileButton } from '@/panels/files/FileLink'
import { EditDiff } from '@/panels/tasks/EditDiff'
import { EditedTag, RanInput } from '@/panels/tasks/SentCall'
import { TrimmedText } from '@/panels/tasks/TrimmedText'
import { CALM_DETAIL, CALM_ROW } from '@/panels/tasks/calm-classes'
import { useSentCall } from '@/panels/tasks/sent-calls'

/** The file a call that edits one changes, whose card links to it in Files. */
const touchedFile = (block: ToolUseBlock) => {
  const path = block.edit?.changes[0]?.path
  return path === '' ? undefined : path
}

const ICONS: Record<ToolKind, LucideIcon> = {
  command: SquareTerminal,
  monitor: Activity,
  read: FileText,
  edit: FilePen,
  search: Search,
  web: Globe,
  agent: Bot,
  todo: ListTodo,
  mcp: Plug,
  other: Wrench,
}

export function ToolKindIcon({ kind, className }: { kind: ToolKind; className?: string }) {
  const Icon = ICONS[kind]
  return <Icon aria-hidden className={cn('size-3.5 shrink-0', className)} />
}

export function ToolOutput({ taskId, result }: { taskId: string; result: ToolResultRef }) {
  const source = result.trimmed ? { taskId, rowId: result.rowId, toolUseId: result.callId, pick: fullResultText } : null
  return (
    <TrimmedText
      text={resultText(result)}
      source={source}
      label="Full output"
      className={cn('max-h-96', result.failed && 'text-destructive')}
    />
  )
}

export function ToolDetails({
  className,
  resultRow,
  summary,
  children,
}: {
  className?: string
  /** The message holding the call's result, so find can show a hit in it. */
  resultRow: number | undefined
  summary: ReactNode
  children: ReactNode
}) {
  return (
    <details
      className={cn(
        'group/tool border-l-2 border-border bg-muted/40 text-xs calm:border-l-0 calm:bg-transparent calm:text-[13.5px]',
        className,
      )}
      data-result-row={resultRow}
      data-starts="tool"
      data-ends="tool"
    >
      <summary
        className={cn(
          'flex min-h-7 cursor-pointer list-none items-center gap-2 px-2 py-1 hover:bg-muted/60 pointer-coarse:min-h-11',
          CALM_ROW,
        )}
      >
        <ChevronRight
          data-tool-chevron=""
          className="size-3 shrink-0 transition-transform group-open/tool:rotate-90 motion-reduce:transition-none calm:text-muted-foreground/70"
        />
        {summary}
      </summary>
      <div className="space-y-2 border-t border-border px-2 py-2 calm:border-t-0 calm:pt-1 calm:pb-2 calm:pr-0 calm:pl-6 calm:max-md:pl-0">
        {children}
      </div>
    </details>
  )
}

/** How long a call has been running, ticking every second while it is shown. */
export function RunningFor({ since }: { since: string }) {
  const now = useNow(true)
  return <>{elapsedLabel(now - Date.parse(since))}</>
}

export function Spinner() {
  return <Loader2 aria-hidden className="size-3 shrink-0 animate-spin motion-reduce:animate-none calm:text-running" />
}

/** Marks a call that acts beyond this machine, which the audit log records. */
export function OutwardMark({ count }: { count?: number }) {
  const calls = count === 1 ? '1 outward call' : `${String(count)} outward calls`
  const label = count === undefined ? 'Outward call' : calls
  return (
    <Hint text={`${label}: acts beyond this machine and is recorded in the audit log`}>
      <span
        role="img"
        aria-label={label}
        data-testid="tool-outward"
        className="flex shrink-0 items-center gap-0.5 text-warning-text calm:text-muted-foreground"
      >
        <AlertTriangle aria-hidden className="size-3" />
        {count !== undefined && count > 1 && <span className="tabular-nums">{count}</span>}
      </span>
    </Hint>
  )
}

const BACKGROUND_LABEL: Record<BackgroundStatus, string> = {
  running: 'running',
  completed: 'done',
  failed: 'failed',
  stopped: 'stopped',
  killed: 'stopped',
}

interface StatusProps {
  block: ToolUseBlock
  startedAt: string
  result: ToolResultRef | undefined
  running: boolean
  background: BackgroundStatus | undefined
}

/** Running time, a failure with its exit code, or a quiet mark and duration once done. */
export function CallStatus({ block, startedAt, result, running, background }: StatusProps) {
  if (result === undefined) {
    return (
      <span className="flex shrink-0 items-center gap-1 text-muted-foreground tabular-nums" data-testid="tool-running">
        {running ? (
          <>
            <Spinner />
            running <RunningFor since={startedAt} />
          </>
        ) : (
          'no result'
        )}
      </span>
    )
  }
  if (result.stopped === true) {
    return (
      <span className="shrink-0 text-muted-foreground" data-testid="tool-stopped">
        stopped
      </span>
    )
  }
  if (result.failed) {
    const code = exitCode(resultText(result))
    return (
      <span className="flex shrink-0 items-center gap-0.5 text-destructive" data-testid="tool-failed">
        <X aria-hidden className="size-3" />
        {code === null ? 'failed' : `exit ${String(code)}`}
      </span>
    )
  }
  if (background !== undefined) {
    const watching = background === 'running'
    return (
      <span
        className={cn(
          'flex shrink-0 items-center gap-1 text-muted-foreground',
          background === 'failed' && 'text-destructive',
        )}
        data-testid="tool-background"
      >
        {watching && <Spinner />}
        {watching && block.shell?.action === 'watch' ? 'watching' : BACKGROUND_LABEL[background]}
      </span>
    )
  }
  const took = durationOf(startedAt, result.at)
  return (
    <span className="flex shrink-0 items-center gap-1 text-muted-foreground tabular-nums">
      {took}
      <Check aria-label="Done" className="size-3 opacity-60" />
    </span>
  )
}

/** The call as a sentence with its quiet detail, as the Calm column reads it. */
function CallSentence({ block, live, failed }: { block: ToolUseBlock; live: boolean; failed: boolean }) {
  const { text, detail } = toolSentence(block, live)
  return (
    <>
      <ToolKindIcon kind={toolKind(block)} className="size-3.5 text-muted-foreground/70" />
      <Hint slow text={block.name}>
        <span className={cn('min-w-0 truncate font-medium text-foreground', failed && 'text-destructive')}>{text}</span>
      </Hint>
      <span className={cn('min-w-0 flex-1 truncate', CALM_DETAIL)} data-testid="tool-summary">
        {detail}
      </span>
    </>
  )
}

interface NameProps {
  block: ToolUseBlock
  running: boolean
  /** Its result is in. */
  done: boolean
  failed: boolean
}

/** The tool's icon and name, and what the call does; a phone shows only where a Slack send goes. */
function CallName({ block, running, done, failed }: NameProps) {
  const [calm] = useCalmLayout()
  const name = toolName(block.name)
  const slack = useSlackSummary(block)
  const summary = slack ?? toolSummary(block)
  if (calm && slack === null) {
    return <CallSentence block={block} live={running && !done} failed={failed} />
  }
  return (
    <>
      <ToolKindIcon kind={toolKind(block)} className="size-3 text-muted-foreground" />
      <Hint slow text={block.name}>
        <span className={cn('min-w-0 truncate font-semibold', slack !== null && 'max-sm:hidden')}>
          {name.server !== null && <span className="font-normal text-muted-foreground">{name.server}.</span>}
          {name.name}
        </span>
      </Hint>
      <Hint slow text={commandLine(block) ?? summary}>
        <span className="min-w-0 flex-1 truncate text-muted-foreground" data-testid="tool-summary">
          {summary}
        </span>
      </Hint>
    </>
  )
}

export interface ToolCallProps {
  taskId: string
  rowId: number
  /** When the call was made, for the running time. */
  startedAt: string
  block: ToolUseBlock
  result: ToolResultRef | undefined
  outward: boolean
  inputTrimmed: boolean
  running: boolean
  /** The background process the call started, such as a Monitor's watch. */
  background: BackgroundStatus | undefined
}

/** An edit's diff card in the Calm column; any other call, or classic, shows its input as sent. */
function CallInputOrDiff({
  block,
  path,
  input,
}: {
  block: ToolUseBlock
  path: string | undefined
  input: ReactElement
}): ReactElement {
  const [calm] = useCalmLayout()
  if (!calm || path === undefined || toolKind(block) !== 'edit') {
    return input
  }
  return <EditDiff call={block} path={path} fallback={input} />
}

/**
 * One call on one line; opening it shows the full input and the result. A call the user edited
 * before it ran shows its input as it ran, with the agent's draft under it once opened.
 */
export function ToolCall({
  taskId,
  rowId,
  startedAt,
  block,
  result,
  outward,
  inputTrimmed,
  running,
  background,
}: ToolCallProps) {
  const failed = result?.failed === true
  const inputSource = inputTrimmed ? { taskId, rowId, toolUseId: block.callId, pick: fullInputText } : null
  const sent = useSentCall(block.callId)
  const shown = sent === undefined ? block : { ...block, input: sent.input }
  const output = result ? resultText(result) : ''
  const refused = refusals(output)
  const touched = touchedFile(block)
  return (
    <ToolDetails
      className={cn(
        outward && 'border-warning bg-warning/10 calm:bg-transparent',
        (failed || refused.length > 0) && 'border-destructive',
      )}
      resultRow={result?.rowId}
      summary={
        <>
          <CallName block={shown} running={running} done={result !== undefined} failed={failed} />
          {touched !== undefined && <ToolFileButton path={touched} />}
          {sent !== undefined && <EditedTag />}
          {outward && <OutwardMark />}
          {refused.length > 0 && (
            <Hint text={refused.join('\n')}>
              <span
                className="flex shrink-0 items-center gap-1 font-semibold text-destructive calm:font-normal calm:text-muted-foreground"
                data-testid="sandbox-blocked"
              >
                <ShieldAlert className="size-3" /> blocked
              </span>
            </Hint>
          )}
          <CallStatus block={block} startedAt={startedAt} result={result} running={running} background={background} />
        </>
      }
    >
      <CallInputOrDiff
        block={block}
        path={touched}
        input={<RanInput block={block} sent={sent} source={inputSource} taskId={taskId} />}
      />
      {result ? (
        <div className="space-y-2 border-t border-border pt-2">
          <ToolOutput taskId={taskId} result={result} />
        </div>
      ) : (
        !running && <p className="text-muted-foreground">No result was recorded for this call.</p>
      )}
    </ToolDetails>
  )
}

/** A result whose call sits in messages that are not loaded yet. */
export function OrphanResult({ taskId, result }: { taskId: string; result: ToolResultRef }) {
  return (
    <ToolDetails
      resultRow={undefined}
      summary={
        <>
          <span className="shrink-0 font-semibold">Tool output</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">call is in earlier messages</span>
        </>
      }
    >
      <ToolOutput taskId={taskId} result={result} />
    </ToolDetails>
  )
}
