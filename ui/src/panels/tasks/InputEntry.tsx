import {
  QUIET_LABELS,
  quietReason,
  type AgentInput,
  type AgentInputKind,
  type ChannelInput,
  type EaNoticeSeverity,
  type InputSubtask,
  type PrInput,
  type PrInputKind,
  type PrQuietReason,
  type SetiInput,
  type TaskInput,
  type TeamInput,
  type ThreadInput,
  type WorkspaceInput,
} from '@seti/shared'
import {
  AlertTriangle,
  Bot,
  CircleCheck,
  ChevronDown,
  CircleX,
  Clock,
  ExternalLink,
  FileX,
  GitMerge,
  GitPullRequestClosed,
  Lock,
  MessageCircleQuestion,
  MessageSquare,
  MessageSquareReply,
  MessageSquareText,
  MessagesSquare,
  Plane,
  TimerOff,
  Webhook,
  type LucideIcon,
} from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Hint } from '@/components/Hint'
import { LinkedText } from '@/components/links/LinkedText'
import { MarkdownLine } from '@/components/markdown-text/MarkdownText'
import { plainLine } from '@/components/markdown-text/parsed'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { UserWordsChip } from '@/components/user-words/UserWordsChip'
import { useFollowedThread } from '@/hooks/useFollowedThread'
import { CHEVRON_TURN } from '@/lib/motion'
import { navigate } from '@/lib/route'
import { subtaskRouteId } from '@/lib/subtasks'
import { cn } from '@/lib/utils'
import { FoldedBody } from '@/panels/tasks/FoldedBody'
import { namedUpdateTitle } from '@/panels/tasks/thread-place'

const Markdown = lazy(async () => import('@/components/Markdown').then((m) => ({ default: m.Markdown })))

/** An update's box: a hairline rounded card. */
const BOX = 'rounded-xl border border-border bg-transparent text-ui'
const HEAD = 'flex items-start gap-2.5 px-3.5 py-2.5'
const BODY = 'border-t border-border px-3.5 py-2.5'

const KIND_STYLES: Record<PrInputKind, { icon: LucideIcon; className: string }> = {
  ci_failed: { icon: CircleX, className: 'text-destructive' },
  ci_passed: { icon: CircleCheck, className: 'text-success' },
  review: { icon: MessageSquareText, className: 'text-primary' },
  comment: { icon: MessageSquare, className: 'text-primary' },
  conflict: { icon: AlertTriangle, className: 'text-warning-text' },
  merged: { icon: GitMerge, className: 'text-success' },
  closed: { icon: GitPullRequestClosed, className: 'text-muted-foreground' },
}

const QUIET_TIPS: Record<PrQuietReason, string> = {
  own_action: 'The agent did this itself, so Seti recorded it without telling the agent',
  repeat: 'The agent already has this result for the same commit, so Seti only recorded it',
  nothing_pending: 'Nothing waited for this pass: it started no turn and goes with the next one',
}

/** Marks an update the agent has not read yet, one the user dismissed, or one Seti only recorded. */
function StateBadge({ input, queued }: { input: TaskInput; queued: boolean }) {
  const quiet = quietReason(input)
  if (quiet !== undefined) {
    return (
      <Hint text={QUIET_TIPS[quiet]}>
        <Badge data-quiet={quiet}>{QUIET_LABELS[quiet]}</Badge>
      </Hint>
    )
  }
  if (input.dismissed_at !== undefined) {
    return <Badge>dismissed</Badge>
  }
  return queued ? <Badge variant="warning">queued</Badge> : null
}

const TEAM_FROM: Partial<Record<string, string>> = { user: 'you', ea: 'the EA' }

/** A group chat message that mentioned the task or went to every active task. */
function TeamEntry({ input, queued, at }: { input: TeamInput; queued: boolean; at: string }) {
  const from = TEAM_FROM[input.subject] ?? input.subject
  return (
    <div className={BOX} data-kind="input" data-input={`team-${input.kind}`}>
      <div className={HEAD}>
        {input.kind === 'direct' ? (
          <Lock className="mt-0.5 size-3.5 shrink-0 text-actor-agent" />
        ) : (
          <MessagesSquare className="mt-0.5 size-3.5 shrink-0 text-actor-agent" />
        )}
        <span className="min-w-0 flex-1 font-medium text-foreground">
          {input.kind === 'direct' ? `Direct message from ${from}` : `Group chat, from ${from}`}
          {input.kind === 'broadcast' && <span className="font-normal text-muted-foreground"> to every agent</span>}
        </span>
        {input.receipt !== undefined && (
          <UserWordsChip
            messageId={input.message_id}
            known={{ receipt: input.receipt, citedAt: input.receipt.cited_at ?? at }}
            to="this agent"
          />
        )}
        <StateBadge input={input} queued={queued} />
      </div>
      {input.subject === 'user' ? (
        <FoldedBody className={cn(BODY, 'break-words whitespace-pre-wrap text-foreground')}>
          <LinkedText text={input.body} />
        </FoldedBody>
      ) : (
        <FoldedBody className={cn(BODY, 'break-words text-foreground')}>
          <Suspense fallback={<div className="whitespace-pre-wrap">{input.body}</div>}>
            <Markdown text={input.body} />
          </Suspense>
        </FoldedBody>
      )}
    </div>
  )
}

/** An edit to a workspace file that Seti did not apply, with the reason it gave the agent. */
function WorkspaceEntry({ input, queued }: { input: WorkspaceInput; queued: boolean }) {
  return (
    <div className={BOX} data-kind="input" data-input="workspace-rejected">
      <div className={HEAD}>
        <FileX className="mt-0.5 size-3.5 shrink-0 text-warning-text" />
        <span className="min-w-0 flex-1 font-medium text-foreground">{input.title}</span>
        <StateBadge input={input} queued={queued} />
      </div>
      <FoldedBody className={cn(BODY, 'break-words whitespace-pre-wrap text-foreground')}>
        <LinkedText text={input.body} />
      </FoldedBody>
    </div>
  )
}

/** A denial or an expiry is the user's choice, so it reads muted rather than as a failure. */
const SETI_STYLES: Record<SetiInput['kind'], { icon: LucideIcon; className: string }> = {
  allowed: { icon: CircleCheck, className: 'border-success text-success' },
  denied: { icon: CircleX, className: 'border-border text-muted-foreground' },
  expired: { icon: Clock, className: 'border-border text-muted-foreground' },
  back: { icon: Plane, className: 'border-primary text-primary' },
  answered: { icon: MessageCircleQuestion, className: 'border-primary text-primary' },
  work_stopped: { icon: TimerOff, className: 'border-border text-muted-foreground' },
}

function SetiEntry({ input, queued }: { input: SetiInput; queued: boolean }) {
  const { icon: Icon, className } = SETI_STYLES[input.kind]
  return (
    <div className={cn(BOX, className)} data-kind="input" data-input={`seti-${input.kind}`}>
      <div className={HEAD}>
        <Icon className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 font-medium text-foreground">{input.title}</span>
        <StateBadge input={input} queued={queued} />
      </div>
      <FoldedBody className={cn(BODY, 'break-words whitespace-pre-wrap text-foreground')}>
        <LinkedText text={input.body} />
      </FoldedBody>
    </div>
  )
}

const SEVERITY_STYLES: Record<EaNoticeSeverity, string> = {
  critical: 'text-destructive',
  warning: 'text-warning-text',
  success: 'text-success',
  info: 'text-primary',
}

/** An event from a webhook channel the task subscribes to; its text came from outside. */
function ChannelEntry({ input, queued }: { input: ChannelInput; queued: boolean }) {
  return (
    <div className={cn(BOX, SEVERITY_STYLES[input.severity])} data-kind="input" data-input="channel">
      <div className={HEAD}>
        <Webhook className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 text-foreground">
          <MarkdownLine text={input.title} links className="font-medium" />
          <span className="block text-muted-foreground">
            {input.channel}, from {input.subject}
            {input.kind !== '' && <span className="font-mono"> {input.kind}</span>}
          </span>
        </span>
        <StateBadge input={input} queued={queued} />
        {input.url !== null && (
          <a
            href={input.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${input.title}`}
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
      {input.body !== '' && (
        <FoldedBody className={cn(BODY, 'break-words whitespace-pre-wrap text-foreground')}>
          <LinkedText text={input.body} />
        </FoldedBody>
      )}
    </div>
  )
}

/** A reply in a thread outside Seti the agent posted in: who, where, the first words and a link. */
function ThreadEntry({ taskId, input, queued }: { taskId: string; input: ThreadInput; queued: boolean }) {
  const title = namedUpdateTitle(input, useFollowedThread(taskId, input.follow_id))
  return (
    <div className={BOX} data-kind="input" data-input="thread">
      <div className={HEAD}>
        <MessageSquareReply className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 text-foreground">
          <span className="font-medium" data-testid="thread-update-title">
            {title}
          </span>
          {input.body !== '' && (
            <Hint slow text={plainLine(input.body)}>
              <MarkdownLine text={input.body} className="line-clamp-2 break-words text-muted-foreground" />
            </Hint>
          )}
        </span>
        <StateBadge input={input} queued={queued} />
        {input.url !== null && (
          <a
            href={input.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open the thread of ${title}`}
            className="relative shrink-0 text-muted-foreground hover:text-foreground touch-hit"
          >
            <ExternalLink className="size-3.5" />
          </a>
        )}
      </div>
    </div>
  )
}

const AGENT_STYLES: Record<AgentInputKind, string> = {
  idle: 'text-success',
  error: 'text-destructive',
  stopped: 'text-muted-foreground',
}

/** Another agent ended a turn this agent waited for; the body is its final message. */
function AgentEntry({ input, queued }: { input: AgentInput; queued: boolean }) {
  return (
    <div className={cn(BOX, AGENT_STYLES[input.kind])} data-kind="input" data-input={`agent-${input.kind}`}>
      <div className={HEAD}>
        <Bot className="mt-0.5 size-3.5 shrink-0" />
        <button
          type="button"
          className="min-w-0 flex-1 text-left font-medium text-foreground hover:underline"
          onClick={() => {
            navigate('agents', input.task_id)
          }}
        >
          {input.title}
        </button>
        <StateBadge input={input} queued={queued} />
      </div>
      {input.body !== '' && (
        <FoldedBody className={cn(BODY, 'break-words text-foreground')}>
          <Suspense fallback={<div className="whitespace-pre-wrap">{input.body}</div>}>
            <Markdown text={input.body} />
          </Suspense>
        </FoldedBody>
      )}
    </div>
  )
}

/** The subagent a PR update was routed to, through its parent agent; opens it. */
function SubtaskChip({ taskId, subtask }: { taskId: string; subtask: InputSubtask }) {
  const agent = subtask.agent_id === null ? '' : ` (${subtask.agent_id})`
  return (
    <Hint text={`For subagent ${subtask.description}, handed to the parent agent with SendMessage${agent}`}>
      <button
        type="button"
        className="relative flex max-w-40 min-w-0 shrink items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-meta text-muted-foreground hover:text-foreground touch-hit"
        data-testid="input-subtask"
        onClick={() => {
          navigate('agents', subtaskRouteId(taskId, subtask.tool_use_id))
        }}
      >
        <Bot className="size-3.5 shrink-0" />
        <span className="truncate">{subtask.description}</span>
      </button>
    </Hint>
  )
}

interface PrEntryProps {
  taskId: string
  input: PrInput
  queued: boolean
}

/** A PR update shows its title; the body stays folded until opened. */
function PrEntry({ taskId, input, queued }: PrEntryProps) {
  const style = KIND_STYLES[input.kind]
  const Icon = style.icon
  const heading = (
    <>
      <Icon className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 font-medium text-foreground">{input.title}</span>
    </>
  )
  return (
    <Collapsible className={cn('group/pr', BOX, style.className)} data-kind="input" data-input={input.kind}>
      <div className="flex flex-wrap items-center gap-x-2 pr-3.5">
        {input.body === '' ? (
          <div className="flex min-w-0 flex-[1_1_14rem] items-start gap-2.5 py-2.5 pl-3.5">{heading}</div>
        ) : (
          <CollapsibleTrigger className="flex min-w-0 flex-[1_1_14rem] items-start text-left pointer-coarse:min-h-11 pointer-coarse:items-center gap-2.5 rounded-l-xl py-2.5 pl-3.5 hover:bg-transparent">
            {heading}
            <ChevronDown
              className={cn(
                'mt-0.5 size-3.5 shrink-0 text-muted-foreground group-data-[state=open]/pr:rotate-180 pointer-coarse:mt-0',
                CHEVRON_TURN,
              )}
            />
          </CollapsibleTrigger>
        )}
        <div className="ml-auto flex max-w-full min-w-0 items-center gap-2 py-1 pl-2">
          {input.subtask !== undefined && <SubtaskChip taskId={taskId} subtask={input.subtask} />}
          <StateBadge input={input} queued={queued} />
          {input.url !== null && (
            <a
              href={input.url}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${input.subject} on GitHub`}
              className="relative shrink-0 text-muted-foreground hover:text-foreground touch-hit"
            >
              <ExternalLink className="size-3.5" />
            </a>
          )}
        </div>
      </div>
      <CollapsibleContent className={cn(BODY, 'max-h-72 overflow-y-auto text-foreground')}>
        <Suspense fallback={<div className="whitespace-pre-wrap">{input.body}</div>}>
          <Markdown text={input.body} html />
        </Suspense>
      </CollapsibleContent>
    </Collapsible>
  )
}

interface EntryProps {
  taskId: string
  input: TaskInput
  queued: boolean
  /** When the update reached the transcript. */
  at: string
}

function SourceEntry({ taskId, input, queued, at }: EntryProps) {
  switch (input.source) {
    case 'team':
      return <TeamEntry input={input} queued={queued} at={at} />
    case 'workspace':
      return <WorkspaceEntry input={input} queued={queued} />
    case 'channel':
      return <ChannelEntry input={input} queued={queued} />
    case 'thread':
      return <ThreadEntry taskId={taskId} input={input} queued={queued} />
    case 'pr':
      return <PrEntry taskId={taskId} input={input} queued={queued} />
    case 'agent':
      return <AgentEntry input={input} queued={queued} />
    case 'seti':
      return <SetiEntry input={input} queued={queued} />
  }
}

/** An update from outside the conversation, marked while unread, once dismissed or when quiet. */
export function InputEntry(props: EntryProps) {
  const { input } = props
  const entry = <SourceEntry {...props} />
  if (quietReason(input) !== undefined) {
    return <div className="opacity-60">{entry}</div>
  }
  return input.dismissed_at === undefined ? (
    entry
  ) : (
    <div className="opacity-60" data-dismissed>
      {entry}
    </div>
  )
}
