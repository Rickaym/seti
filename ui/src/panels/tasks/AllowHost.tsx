import { hostFlags } from '@seti/shared'
import { Check, Globe, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { apiPost, errorText } from '@/api'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/lib/toast'

/**
 * Allow host for a host the agent's sandbox refused: the user's own answer to a host request, for
 * this agent or every agent. Says Allowed once it is.
 */
export function AllowHost({ taskId, host, className }: { taskId: string; host: string; className?: string }) {
  const [open, setOpen] = useState(false)
  const [everyAgent, setEveryAgent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [allowed, setAllowed] = useState(false)
  const scopeId = useId()

  const allow = async () => {
    setBusy(true)
    try {
      await apiPost(`/tasks/${taskId}/refused-hosts`, { host, scope: everyAgent ? 'all' : 'agent' })
      setAllowed(true)
      setOpen(false)
    } catch (e) {
      toast.error(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  if (allowed) {
    return (
      <span className="flex shrink-0 items-center gap-1 text-meta">
        <Check className="size-3.5" aria-hidden />
        Allowed
      </span>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" className={className}>
          <Globe />
          Allow host
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-auto max-w-72 gap-2 text-xs">
        <p>Lets the agent reach {host} from its next request.</p>
        {hostFlags(host).map((flag) => (
          <p key={flag} className="flex items-center gap-1 text-warning-text">
            <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
            {flag}
          </p>
        ))}
        <span className="flex items-center gap-1.5 text-muted-foreground">
          <Switch id={scopeId} size="sm" checked={everyAgent} onCheckedChange={setEveryAgent} />
          <label htmlFor={scopeId}>All agents</label>
        </span>
        <Button size="sm" disabled={busy} onClick={() => void allow()}>
          <Check />
          Allow
        </Button>
      </PopoverContent>
    </Popover>
  )
}
