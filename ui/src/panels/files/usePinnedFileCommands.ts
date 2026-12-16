import type { Task } from '@seti/shared'
import { Pin } from 'lucide-react'
import { useEffect } from 'react'
import { usePalette } from '@/components/palette/palette-store'
import { useCommands } from '@/components/palette/useCommands'
import { reloadPins, useFilePins } from '@/panels/files/file-pins'
import type { FilesPane } from '@/panels/files/useFilesPane'
import { useAgentFrame } from '@/panels/tasks/agent-frame'

/**
 * The open agent's pinned files in the palette, each opening in its Files; they load as the
 * palette opens over the agent in view, so an agent costs no request until then.
 */
export function usePinnedFileCommands(task: Pick<Task, 'id' | 'title'>, pane: FilesPane): void {
  const inView = useAgentFrame()?.focused !== false
  const pins = useFilePins(task.id)
  const { open } = usePalette()
  useEffect(() => {
    if (open && inView) {
      void reloadPins(task.id)
    }
  }, [open, inView, task.id])
  useCommands(
    (pins?.pins ?? [])
      .filter((pin) => !pin.missing)
      .map((pin) => ({
        id: `files.pinned.${task.id}.${String(pin.id)}`,
        title: `Open ${pin.name}`,
        detail: [pin.root_label, pin.folder].filter((part) => part !== '').join(' / '),
        icon: Pin,
        group: 'Current agent' as const,
        keywords: `pinned file ${pin.path}`,
        when: (context) => context.agent?.id === task.id,
        run: () => {
          pane.links.open({ root: pin.root, path: pin.path, type: 'file' })
        },
      })),
  )
}
