import { awayCount, type AwayAgent, type AwaySummary as Summary } from '@seti/shared'
import { ChevronRight, Plane } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAway } from '@/hooks/useAway'
import { navigate } from '@/lib/route'

const SEEN_KEY = 'seti.away.seen'

function seenSince(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

function markSeen(since: string): void {
  try {
    localStorage.setItem(SEEN_KEY, since)
  } catch {
    // Without storage the summary shows again on the next load, which loses nothing.
  }
}

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** What Away did for one agent, by kind. */
function counts(agent: AwayAgent): string {
  const parts = [
    agent.denied > 0 ? `${String(agent.denied)} denied` : null,
    agent.answered > 0 ? `${String(agent.answered)} answered` : null,
    agent.shelved > 0 ? `${String(agent.shelved)} shelved` : null,
  ]
  return parts.filter((part) => part !== null).join(', ')
}

function AgentRow({ agent, onOpen }: { agent: AwayAgent; onOpen: () => void }) {
  const items = agent.items.map((item) => `${item.outcome}: ${item.what}`).join('\n')
  return (
    <li>
      <button
        type="button"
        title={items}
        onClick={onOpen}
        className="flex min-h-11 w-full items-center gap-3 px-2.5 py-1.5 text-left hover:bg-accent focus-visible:bg-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{agent.task_title}</span>
          <span className="block text-xs text-muted-foreground">{counts(agent)}</span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )
}

function SummaryDialog({ summary, onClose }: { summary: Summary; onClose: () => void }) {
  const total = summary.agents.reduce((sum, agent) => sum + awayCount(agent), 0)
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          onClose()
        }
      }}
    >
      <DialogContent className="gap-3 sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Plane className="size-4" />
            While you were away
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          Seti answered {plural(total, 'request')} of {plural(summary.agents.length, 'agent')} for you and allowed
          nothing. Each agent is told you are back and may ask again; shelved changes wait in Requests.
        </p>
        <ul
          aria-label="Agents Away answered"
          className="max-h-[min(20rem,50dvh)] divide-y divide-border overflow-y-auto border border-border"
        >
          {summary.agents.map((agent) => (
            <AgentRow
              key={agent.task_id}
              agent={agent}
              onOpen={() => {
                onClose()
                navigate('agents', agent.task_id)
              }}
            />
          ))}
        </ul>
        <DialogFooter>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Shows once, on each device, what Away answered the last time the user was away. */
export function AwaySummary() {
  const away = useAway()
  const [seen, setSeen] = useState(seenSince)
  const last = away?.on === false ? away.last : null
  if (last === null || last.since === seen) {
    return null
  }
  return (
    <SummaryDialog
      summary={last}
      onClose={() => {
        markSeen(last.since)
        setSeen(last.since)
      }}
    />
  )
}
