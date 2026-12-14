import { MCP_HOST_WARNING, type McpHostState } from '@seti/shared'
import { MonitorCog } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useConfirm } from '@/components/ui/confirm-context'
import { Switch } from '@/components/ui/switch'

const HINT: Record<McpHostState, string> = {
  off: "Runs in each agent's sandbox. Turn on to run it on this machine and relay its tools to agents.",
  on: `Runs on this machine. ${MCP_HOST_WARNING}`,
  changed:
    'Its config changed after you turned this on, so it runs in each sandbox again. Turn it on again to run it here.',
}

/** The Host switch of a stdio server of the user's own config: where its process runs. */
export function HostSwitch({
  name,
  state,
  onChange,
}: {
  name: string
  state: McpHostState
  onChange: (on: boolean) => void
}) {
  const confirm = useConfirm()
  const change = async (on: boolean) => {
    if (on) {
      const asked = { title: 'Run on the host', message: MCP_HOST_WARNING, confirmLabel: 'Run here', icon: MonitorCog }
      if (!(await confirm(asked))) {
        return
      }
    }
    onChange(on)
  }
  return (
    <Hint text={HINT[state]} side="left">
      <span className="mr-2 flex shrink-0 items-center gap-1.5 text-meta text-muted-foreground">
        <MonitorCog className="size-3.5" aria-hidden />
        Host
        <Switch
          aria-label={`${name} runs on the host`}
          checked={state === 'on'}
          onCheckedChange={(on) => void change(on)}
        />
      </span>
    </Hint>
  )
}
