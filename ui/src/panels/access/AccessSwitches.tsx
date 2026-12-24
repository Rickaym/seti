import type { Task, TaskAccessView } from '@seti/shared'
import { DockerRow } from './DockerSwitch'
import { ProxyRow } from './ProxySwitch'
import { ScrubRow } from './ScrubSwitch'

/** The agent's own on/off switches beside its access items: Proxy, Docker and Scrub output. */
export function AccessSwitches({
  task,
  view,
  setView,
  onChanged,
}: {
  task: Task
  view: TaskAccessView
  setView: (view: TaskAccessView) => void
  onChanged: () => void
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <ProxyRow task={task} sandboxed={view.sandboxed} onSaved={onChanged} />
      <DockerRow
        task={task}
        docker={view.docker}
        onSaved={(on) => {
          setView({ ...view, docker: { ...view.docker, on } })
          onChanged()
        }}
      />
      <ScrubRow
        task={task}
        on={view.scrub_output}
        onSaved={(on) => {
          setView({ ...view, scrub_output: on })
        }}
      />
    </div>
  )
}
