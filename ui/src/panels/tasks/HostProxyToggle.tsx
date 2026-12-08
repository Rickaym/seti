import type { Task } from '@seti/shared'
import { apiPatch, errorText } from '@/api'
import { SettingSwitch } from '@/components/SettingSwitch'
import { toast } from '@/lib/toast'

const HINT = {
  on:
    "Seti's proxy on: the agent's HTTP goes through its proxy, so its connections, GitHub token, " +
    'GitHub rules and asks, allowlist and audit apply. Docker, ssh and its own logins stay as yours.',
  off: "Seti's proxy off: outside the sandbox the agent reaches the network and your logins directly.",
}

/** Seti's proxy for an agent that runs outside the sandbox; it applies from the next turn. */
export function HostProxyToggle({ task, running, onChanged }: { task: Task; running: boolean; onChanged: () => void }) {
  const save = async (on: boolean) => {
    try {
      await apiPatch<Task>(`/tasks/${task.id}`, { unsandboxed_proxy: on })
      toast.success(running ? 'Applies from the next turn, or restart now' : 'Applies from the next turn')
      onChanged()
    } catch (e) {
      toast.error(errorText(e))
    }
  }
  return (
    <span className="flex flex-col gap-1">
      <SettingSwitch
        showLabel
        checked={task.unsandboxed_proxy}
        onCheckedChange={(on) => {
          void save(on)
        }}
        label="Seti's proxy"
        hint={`${task.unsandboxed_proxy ? HINT.on : HINT.off} Changing it restarts the session at the next turn.`}
      />
      <span className="text-muted-foreground text-xs" data-testid="host-proxy-note">
        Not enforced outside the sandbox: the agent can still go around it.
      </span>
    </span>
  )
}
