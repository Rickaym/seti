import type { Task } from '@seti/shared'
import { Pin } from 'lucide-react'
import { useCommands } from '@/components/palette/useCommands'
import { useLoadedFilePins } from '@/panels/files/file-pins'
import type { FilesPane } from '@/panels/files/useFilesPane'

/** The open agent's pinned files in the palette, each opening in its Files. */
export function usePinnedFileCommands(task: Pick<Task, 'id' | 'title'>, pane: FilesPane): void {
  const pins = useLoadedFilePins(task.id)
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
