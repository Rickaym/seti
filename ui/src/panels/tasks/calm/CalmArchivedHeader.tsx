import type { Task } from '@seti/shared'
import { Archive } from 'lucide-react'
import type { ReactNode } from 'react'
import { useNarrow } from '@/hooks/useMedia'
import { CalmPhoneBack } from '@/panels/tasks/PhoneBack'
import { ArchivedLight } from '@/panels/tasks/StatusPill'
import { CalmHeaderRow, Crumb } from './CalmAgentHeader'
import { CalmPhoneRow } from './CalmPhoneHeader'
import { useCrumb } from './header-crumb'

function ArchivedMark() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-meta whitespace-nowrap text-muted-foreground">
      <Archive aria-hidden className="size-3.5" />
      Archived
    </span>
  )
}

/** An archived agent's header in the Calm layout: the agent's header row with Restore and Delete. */
export function CalmArchivedHeader({ task, actions }: { task: Task; actions: ReactNode }) {
  const narrow = useNarrow()
  const crumb = useCrumb(task)
  const name = <h2 className="min-w-0 truncate font-heading text-subheading">{task.title}</h2>
  if (narrow) {
    return (
      <CalmPhoneRow
        planet={<ArchivedLight color={task.color} size="header" />}
        back={<CalmPhoneBack />}
        title={name}
        line={
          <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted-foreground">
            <Archive aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{['Archived', crumb].filter((part) => part !== null).join(' \u00b7 ')}</span>
          </span>
        }
        tools={actions}
      />
    )
  }
  return (
    <CalmHeaderRow
      planet={<ArchivedLight color={task.color} size="header" />}
      crumbs={crumb === null ? null : <Crumb>{crumb}</Crumb>}
      title={
        <>
          {name}
          <ArchivedMark />
        </>
      }
      tools={actions}
    />
  )
}
