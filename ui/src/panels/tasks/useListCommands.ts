import { Archive, Import, ListX } from 'lucide-react'
import { useCommands } from '@/components/palette/useCommands'
import { chordLabel, CHORDS } from '@/components/shortcuts/chords'
import { navigate } from '@/lib/route'
import { toggleCalmSidebar, useCalmSidebarOpen } from '@/shell/calm/sidebar-state'
import { setListView, useListView } from './list-view'

/** The Calm agent list's heading actions in the palette; they bring the list into view first. */
export function useListCommands(narrow: boolean): void {
  const view = useListView()
  const open = useCalmSidebarOpen()
  const show = (change: Parameters<typeof setListView>[0]) => {
    if (narrow) {
      navigate('agents')
    } else if (!open) {
      toggleCalmSidebar()
    }
    setListView(change)
  }
  useCommands([
    {
      id: 'agents.archiving',
      title: 'Archive agents',
      titleFor: () => (view.archiving ? 'Hide Archive on agent rows' : 'Archive agents'),
      icon: ListX,
      group: 'View',
      keywords: 'archive on every row clear list',
      run: () => {
        show({ archiving: !view.archiving })
      },
    },
    {
      id: 'agents.archived',
      title: 'Archived agents',
      titleFor: () => (view.archived ? 'Active agents' : 'Archived agents'),
      icon: Archive,
      group: 'View',
      keywords: 'archive list read-only restore',
      run: () => {
        show({ archived: !view.archived })
      },
    },
    {
      id: 'agents.import',
      title: 'Import sessions',
      icon: Import,
      group: 'General',
      keywords: 'claude code transcripts history',
      shortcut: chordLabel(CHORDS.importSessions),
      run: () => {
        show({ importing: true })
      },
    },
  ])
}
