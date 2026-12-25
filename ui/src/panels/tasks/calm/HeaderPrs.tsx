import type { TaskListEntry } from '@seti/shared'
import { GitMerge, GitPullRequest, GitPullRequestClosed, Plus } from 'lucide-react'
import { useMemo, useRef, useState, type ComponentProps } from 'react'
import { Hint } from '@/components/Hint'
import { useLingering } from '@/components/motion/use-lingering'
import { Button } from '@/components/ui/button'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { refreshTasks } from '@/hooks/useTasks'
import { cn } from '@/lib/utils'
import { LinkedPrList } from '@/panels/tasks/LinkedPrList'
import { LinkedPrs } from '@/panels/tasks/PhonePrs'
import { PrPicker } from '@/panels/tasks/PrPicker'
import { orderLinkedPrs, type LinkedPr } from '@/panels/tasks/linked-prs'
import { focusFilter, keepForToasts, prsPath } from '@/panels/tasks/pr-links'
import { usePrStatuses } from '@/panels/tasks/usePrStatuses'
import { prMeta } from './row-meta'

/** The agent's linked PRs with their live status, the most pressing first. */
function useOrderedPrs(task: TaskListEntry) {
  const { statuses, loading, reload } = usePrStatuses(task.pr_urls)
  const prs = useMemo(
    () => orderLinkedPrs(task.pr_urls, { statuses, loading }, task.pr_states.by_url, task.repo_slug),
    [task.pr_urls, statuses, loading, task.pr_states.by_url, task.repo_slug],
  )
  return { prs, reload }
}

interface ChipProps extends Omit<ComponentProps<'button'>, 'onClick'> {
  task: TaskListEntry
  item: LinkedPr
  open: boolean
  onOpen: () => void
  className?: string
}

/** A PR's state by its shape: merged and closed have their own, every open PR the plain one. */
function PrShape({ state }: { state: string }) {
  const icon = 'size-3.5 shrink-0'
  if (state === 'merged') {
    return <GitMerge className={icon} aria-hidden />
  }
  return state === 'closed' ? (
    <GitPullRequestClosed className={icon} aria-hidden />
  ) : (
    <GitPullRequest className={icon} aria-hidden />
  )
}

/** The current PR as a small mark: its shape and number, red only when its checks fail. */
function PrChip({ task, item, open, onOpen, className, ...rest }: ChipProps) {
  const meta = prMeta(item.url, task.pr_states.by_url[item.url], item.pr ?? undefined)
  const state = meta?.state ?? ''
  const name = item.label.replace(/(?<=\S)#/u, ' #')
  return (
    <button
      {...rest}
      type="button"
      data-pr-chip=""
      data-pr-state={state === '' ? undefined : state}
      aria-label={state === '' ? `Pull request ${name}` : `Pull request ${name}, ${state}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
      className={cn(
        'focus-ring inline-flex min-w-0 items-center gap-1 rounded-md px-1.5 text-meta whitespace-nowrap tabular-nums hover:text-foreground',
        meta?.failing === true ? 'text-destructive hover:text-destructive' : 'text-muted-foreground',
        className,
      )}
    >
      <PrShape state={state} />
      {meta === null ? name : `#${meta.number}`}
    </button>
  )
}

/** What the mark's tooltip says: the PR's name and state, then its title. */
function chipHint(task: TaskListEntry, item: LinkedPr): string {
  const meta = prMeta(item.url, task.pr_states.by_url[item.url], item.pr ?? undefined)
  const name = [item.label.replace(/(?<=\S)#/u, ' #'), meta?.state ?? ''].filter((part) => part !== '').join(', ')
  return item.pr?.title === undefined ? name : `${name}: ${item.pr.title}`
}

/** The list the chip and "N more" open: Link PR, then every linked PR with Fix CI first. */
function PrListBody({ task, prs, onClose }: { task: TaskListEntry; prs: readonly LinkedPr[]; onClose: () => void }) {
  const [linking, setLinking] = useState(false)
  const path = prsPath(task.id)
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border py-1 pr-1 pl-3">
        <span className="text-meta font-medium">Linked PRs ({prs.length})</span>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={linking}
          onClick={() => {
            setLinking((was) => !was)
          }}
        >
          <Plus />
          Link PR
        </Button>
      </div>
      {linking && (
        <div className="shrink-0 border-b border-border p-3">
          <PrPicker
            task={task}
            path={path}
            linked={task.pr_urls}
            onLinked={() => {
              setLinking(false)
              refreshTasks()
            }}
          />
        </div>
      )}
      <LinkedPrList prs={prs} path={path} owner="this agent" agent={task} onChanged={refreshTasks} onSent={onClose} />
    </>
  )
}

const MORE =
  'focus-ring -ml-1 shrink-0 rounded-md px-1 text-meta whitespace-nowrap text-muted-foreground tabular-nums hover:text-foreground'

/** The header's PR mark and "+N", both opening the list of every linked PR. */
export function HeaderPrs({ task }: { task: TaskListEntry }) {
  const { prs, reload } = useOrderedPrs(task)
  const [open, setOpen] = useState(false)
  const group = useRef<HTMLDivElement>(null)
  const [first] = prs
  if (first === undefined) {
    return null
  }
  const change = (next: boolean) => {
    setOpen(next)
    if (next) {
      reload()
    }
  }
  const toggle = () => {
    change(!open)
  }
  const more = prs.length - 1
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverAnchor asChild>
        <div ref={group} role="group" aria-label="Pull requests" className="mr-1 flex min-w-0 items-center">
          <Hint slow text={chipHint(task, first)}>
            <PrChip task={task} item={first} open={open} onOpen={toggle} className="h-7" />
          </Hint>
          {more > 0 && (
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-label={`${String(more)} more pull ${more === 1 ? 'request' : 'requests'}`}
              className={cn(MORE, 'h-7')}
              onClick={toggle}
            >
              +{more}
            </button>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        aria-label={`Linked PRs (${String(prs.length)})`}
        className="flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[30rem] max-w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden rounded-xl p-0"
        onPointerDownOutside={(e) => {
          if (e.target instanceof Node && group.current?.contains(e.target) === true) {
            e.preventDefault()
          }
          keepForToasts(e)
        }}
        onFocusOutside={keepForToasts}
        onOpenAutoFocus={focusFilter}
      >
        <PrListBody
          task={task}
          prs={prs}
          onClose={() => {
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

/** The phone header's second line for an agent with PRs: the mark, opening the PRs sheet. */
export function PhonePrLine({ task }: { task: TaskListEntry }) {
  const { prs } = useOrderedPrs(task)
  const [open, setOpen] = useState(false)
  const shown = useLingering(open)
  const [first] = prs
  if (first === undefined) {
    return null
  }
  const more = prs.length - 1
  return (
    <>
      <span role="group" aria-label="Pull requests" className="flex min-w-0 items-center gap-1">
        <PrChip
          task={task}
          item={first}
          open={open}
          className="-mx-1 min-h-6 pointer-coarse:-my-2.5 pointer-coarse:min-h-11"
          onOpen={() => {
            setOpen(true)
          }}
        />
        {more > 0 && <span className="shrink-0 text-meta text-muted-foreground tabular-nums">+{more}</span>}
      </span>
      {shown && (
        <LinkedPrs
          task={task}
          open={open}
          onClose={() => {
            setOpen(false)
          }}
        />
      )}
    </>
  )
}
