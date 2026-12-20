import type { DeskListing } from '@seti/shared'
import { ChevronRight, ConciergeBell } from 'lucide-react'
import { useEffect, useState } from 'react'
import { apiGet, errorText } from '@/api'
import { CalmPageBar } from '@/components/CalmPageBar'
import { agentColorAttr } from '@/lib/agent-color-sheet'
import { navigate } from '@/lib/route'
import { DeskPage } from './DeskPage'
import { agentWords } from './agent-mark'

/** The desks that are on, each opening its page. */
function DeskList() {
  const [desks, setDesks] = useState<DeskListing[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    apiGet<{ desks: DeskListing[] }>('/desks')
      .then((read) => {
        setDesks(read.desks)
      })
      .catch((e: unknown) => {
        setError(errorText(e))
      })
  }, [])
  return (
    <div className="flex h-full min-h-0 flex-col">
      <CalmPageBar title="Desks" />
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 max-md:px-3">
        <div className="mx-auto max-w-180 space-y-2">
          {desks === null && <p className="text-ui text-muted-foreground">{error ?? 'Loading desks'}</p>}
          {desks?.length === 0 && (
            <p className="text-ui text-muted-foreground">
              No desk is on. An agent's desk goes on in its settings, under General.
            </p>
          )}
          {desks?.map((desk) => (
            <button
              key={desk.task_id}
              type="button"
              {...agentColorAttr(desk.color)}
              className="flex w-full items-center gap-3 rounded-[14px] border border-border bg-card px-4 py-3 text-left hover:bg-muted/50 pointer-coarse:min-h-14"
              onClick={() => {
                navigate('agents', desk.task_id)
              }}
            >
              <ConciergeBell className="size-4 shrink-0 text-(--agent)" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-ui font-medium text-foreground">{agentWords(desk.title)}</span>
                {desk.intro !== '' && (
                  <span className="block truncate text-meta text-muted-foreground">{desk.intro}</span>
                )}
              </span>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

/** The Desks section: the list of desks that are on, or one desk's page. */
export function DesksPanel({ selectedId }: { selectedId: string | null }) {
  return selectedId === null ? <DeskList /> : <DeskPage key={selectedId} taskId={selectedId} />
}
