import { Package } from 'lucide-react'
import { showFrame, useAgentTabs } from '@/mods/frame-places'
import type { AgentAction } from '@/panels/tasks/agent-actions'

/** Mod views placed beside agents, which the desktop header shows as icons, as rows. */
export function useModTabActions(taskId: string): AgentAction[] {
  return useAgentTabs(taskId).map((tab) => ({
    label: tab.title,
    icon: Package,
    onSelect: () => {
      showFrame({ key: tab.key, agentId: taskId })
    },
  }))
}
