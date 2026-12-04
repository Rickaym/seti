import type { UiModApi } from '@seti/mod-api'
import { FolderInput } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import type { RecoveredDrawing } from './drawings.js'
import type { PickerState } from './picker-state.js'
import type { RecoveredState } from './recovered-state.js'

interface RecoveredProps {
  api: UiModApi
  state: RecoveredState
  picker: PickerState
}

/** Asks which agent, saves the drawing there as a file, and offers to open it. */
function saveOne(api: UiModApi, state: RecoveredState, picker: PickerState, drawing: RecoveredDrawing): void {
  picker.ask("Save to agent's folder", (agent) => {
    state.save(drawing, agent).then(
      (place) => {
        const open = () => {
          api.agents.openFile(place)
        }
        api.kit.toast(`Saved ${drawing.name} as ${place.path}`, { action: { label: 'Open', onClick: open } })
      },
      (e: unknown) => {
        api.kit.fail('Could not save the drawing', api.kit.errorText(e))
      },
    )
  })
}

/** The drawings the 2.0.0 list kept, each saved as a file in the agent's folder the user picks. */
export function RecoveredDialog({ api, state, picker }: RecoveredProps) {
  const open = useSyncExternalStore(state.subscribe, state.isOpen)
  const drawings = useSyncExternalStore(state.subscribe, state.list)
  const { Button, Dialog } = api.kit
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        state.setOpen(next)
      }}
      title="Recovered drawings"
    >
      <p className="text-sm text-muted-foreground">
        Drawings from the drawings list stay here until you save each one as a file under docs/ in an agent's folder,
        where Files opens it.
      </p>
      {drawings.length === 0 ? (
        <p className="text-sm">Every recovered drawing is saved as a file.</p>
      ) : (
        <ul aria-label="Recovered drawings" className="divide-y divide-border">
          {drawings.map((drawing) => (
            <li key={drawing.id} aria-label={drawing.name} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate text-sm">{drawing.name}</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  saveOne(api, state, picker, drawing)
                }}
              >
                <FolderInput />
                Save to agent's folder
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
