import type { TaskListEntry } from '@seti/shared'
import { refreshTasks } from '@/hooks/useTasks'
import { AgentPrsSheet } from '@/panels/tasks/LinkedPrList'
import { PrPicker } from '@/panels/tasks/PrPicker'
import { orderLinkedPrs } from '@/panels/tasks/linked-prs'
import { prsPath } from '@/panels/tasks/pr-links'
import { usePrStatuses } from '@/panels/tasks/usePrStatuses'

/** The agent's linked PRs with their live status, in a sheet its owner unmounts once closed. */
export function LinkedPrs({ task, open, onClose }: { task: TaskListEntry; open: boolean; onClose: () => void }) {
  const live = usePrStatuses(task.pr_urls)
  const prs = orderLinkedPrs(task.pr_urls, live, task.pr_states.by_url, task.repo_slug)
  const path = prsPath(task.id)
  return (
    <AgentPrsSheet
      prs={prs}
      path={path}
      agent={task}
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose()
        }
      }}
      picker={(done) => (
        <PrPicker
          task={task}
          path={path}
          linked={task.pr_urls}
          onLinked={() => {
            done()
            refreshTasks()
          }}
        />
      )}
    />
  )
}
