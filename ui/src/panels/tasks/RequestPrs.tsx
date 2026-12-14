import type { RequestPr } from '@seti/shared'
import { ExternalLink, GitPullRequest } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { TOUCH_TARGET } from '@/lib/touch'
import { cn } from '@/lib/utils'
import { PR_GROUPS } from '@/panels/tasks/linked-prs'
import { CiBadge } from '@/panels/tasks/pr-badges'

/** Chips a request card shows before the rest fold into "+N". */
const SHOWN = 3

/** The short name the agent header's chips use, such as tool#2136. */
const labelOf = (pr: RequestPr) => `${pr.repo.split('/').at(-1) ?? pr.repo}#${String(pr.number)}`

/** The PR icon the agent header shows, or the linked-PR list's icon for a merged or closed one. */
function StateIcon({ pr }: { pr: RequestPr }) {
  if (pr.state !== 'merged' && pr.state !== 'closed') {
    return <GitPullRequest className="size-3.5 shrink-0" />
  }
  const { icon: Icon, className, title } = PR_GROUPS[pr.state]
  return <Icon className={cn('size-3.5 shrink-0', className)} role="img" aria-label={title} />
}

/** What Seti's words above already say of the one PR, shown on its line in place of a repeat. */
export interface PrFacts {
  text: string
  warn: boolean
}

function RequestPrChip({ pr, facts }: { pr: RequestPr; facts: PrFacts | undefined }) {
  const label = labelOf(pr)
  return (
    <span className="flex min-w-0 items-center gap-1.5" role="group" aria-label={`Pull request ${label}`}>
      <StateIcon pr={pr} />
      <Hint text={facts === undefined ? undefined : (pr.title ?? undefined)}>
        <span className="shrink-0 text-primary">{label}</span>
      </Hint>
      {facts === undefined && pr.title !== null && (
        <Hint text={pr.title}>
          <span className="min-w-0 truncate">{pr.title}</span>
        </Hint>
      )}
      {facts === undefined ? (
        <CiBadge state={pr.ci} />
      ) : (
        <Hint text={facts.text} slow>
          <span
            data-testid="pr-facts"
            className={cn('min-w-0 truncate', facts.warn ? 'text-warning-text' : 'text-muted-foreground')}
          >
            {facts.text}
          </span>
        </Hint>
      )}
      <Hint text={`Open ${pr.repo}#${String(pr.number)} on GitHub`}>
        <a
          className={TOUCH_TARGET}
          href={pr.url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${label} on GitHub`}
        >
          <ExternalLink className="size-3.5" />
        </a>
      </Hint>
    </span>
  )
}

/** The PRs a request's command names, three at most, then how many more; one PR takes `facts`. */
export function RequestPrs({ prs, facts }: { prs: readonly RequestPr[]; facts: PrFacts | undefined }) {
  const more = prs.slice(SHOWN)
  if (prs.length === 0) {
    return null
  }
  return (
    <div className="flex min-w-0 flex-col gap-1" aria-label="Pull requests" role="group">
      {prs.slice(0, SHOWN).map((pr) => (
        <RequestPrChip key={pr.url} pr={pr} facts={prs.length === 1 ? facts : undefined} />
      ))}
      {more.length > 0 && (
        <Hint text={more.map(labelOf).join(', ')}>
          <span className="w-fit text-muted-foreground">+{more.length}</span>
        </Hint>
      )}
    </div>
  )
}
