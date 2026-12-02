import { MCP_SLACK_CLIENT_NOTE, type McpHostState } from '@seti/shared'
import { Hash } from 'lucide-react'
import { Hint } from '@/components/Hint'
import { useConfirm } from '@/components/ui/confirm-context'
import { Switch } from '@/components/ui/switch'

const HINT: Record<McpHostState, string> = {
  off: 'Its calls show in the generic form. Turn on if this is your own Slack MCP server.',
  on: `Marked as your Slack. ${MCP_SLACK_CLIENT_NOTE}`,
  changed: 'Its config changed after you marked it, so its calls show in the generic form. Turn on to mark it again.',
}

/** The Slack switch of a stdio server that offers Slack's tools: whether Seti words it as Slack. */
export function SlackClientSwitch({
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
      const asked = { title: 'Mark as your Slack', message: MCP_SLACK_CLIENT_NOTE, confirmLabel: 'Mark', icon: Hash }
      if (!(await confirm(asked))) {
        return
      }
    }
    onChange(on)
  }
  return (
    <Hint text={HINT[state]} side="left">
      <span className="mr-2 flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
        <Hash className="size-3" aria-hidden />
        Slack
        <Switch
          aria-label={`${name} is your Slack`}
          checked={state === 'on'}
          onCheckedChange={(on) => void change(on)}
        />
      </span>
    </Hint>
  )
}
