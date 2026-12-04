import { defineMod, type ModFileViewProps, type UiModApi } from '@seti/mod-api'
import { FolderInput, PenTool } from 'lucide-react'
import { AgentPicker } from './AgentPicker.js'
import { RecoveredDialog } from './RecoveredDialog.js'
import { newDrawingPath } from './names.js'
import { ownFontsOnly } from './own-fonts.js'
import { PickerState } from './picker-state.js'
import { RecoveredState } from './recovered-state.js'
import { emptyDrawing } from './scene.js'
import manifest from './seti-mod.json' with { type: 'json' }

/** How many names New drawing tries in the same minute before it gives up. */
const ATTEMPTS = 20

/** Excalidraw fetches its fonts from here; the fonts asset folder sits under it. */
const fontBase = (api: UiModApi) => api.assetUrl('fonts').replace(/fonts\/$/, '')

async function loadViewer(api: UiModApi) {
  Object.assign(window, { EXCALIDRAW_ASSET_PATH: fontBase(api) })
  const [view, lib] = await Promise.all([
    import('./DrawingView.js'),
    import('@excalidraw/excalidraw'),
    // eslint-disable-next-line import-x/no-unresolved -- the package exports its CSS for Vite's conditions only
    import('@excalidraw/excalidraw/index.css'),
  ])
  const { DrawingViewer } = view
  return function Drawing(file: ModFileViewProps) {
    return <DrawingViewer api={api} lib={lib} file={file} />
  }
}

/** Creates a drawing under docs/ in the agent's working folder and opens it in the agent's Files. */
async function newDrawing(api: UiModApi, agent: string): Promise<void> {
  const at = new Date()
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const place = await api.agents.createFile(agent, newDrawingPath(at, attempt), emptyDrawing())
    if (place !== null) {
      api.agents.openFile(place)
      return
    }
  }
  throw new Error('Every drawing name for this minute is taken')
}

/**
 * Offers the drawings the 2.0.0 drawings list kept, while any is left: in the palette, on the
 * mod's page, and once in a toast when Seti opens.
 */
function registerRecovered(api: UiModApi, picker: PickerState): void {
  const recovered = new RecoveredState(api)
  const register = () =>
    api.registerCommand({
      id: 'recover',
      icon: FolderInput,
      when: () => recovered.list().length > 0,
      run: () => {
        recovered.setOpen(true)
      },
    })
  let command = register()
  const stop = recovered.subscribe(() => {
    command()
    command = register()
  })
  api.onDispose(() => {
    stop()
    command()
  })
  api.registerInputHook({
    id: 'recovered',
    overlay: function Recovered() {
      return <RecoveredDialog api={api} state={recovered} picker={picker} />
    },
  })
  recovered.refresh().then(
    () => {
      const count = recovered.list().length
      if (count > 0) {
        const what =
          count === 1
            ? '1 drawing from the drawings list waits'
            : `${String(count)} drawings from the drawings list wait`
        api.kit.toast(`${what} to be saved as a file`, {
          action: {
            label: 'Recovered',
            onClick: () => {
              recovered.setOpen(true)
            },
          },
        })
      }
    },
    () => undefined,
  )
}

/** Excalidraw drawings as files in agents' folders, drawn in Files beside the chat. */
export const drawUi = defineMod({
  manifest,
  ui: (api) => {
    api.onDispose(ownFontsOnly())
    api.registerFileViewer({ id: 'drawing', load: async () => loadViewer(api) })
    const picker = new PickerState()
    const make = async (agent: string) => {
      try {
        await newDrawing(api, agent)
      } catch (e) {
        api.kit.fail('Could not create the drawing', api.kit.errorText(e))
      }
    }
    api.registerCommand({
      id: 'new',
      icon: PenTool,
      run: async (_args, { agent }) => {
        if (agent === null) {
          picker.ask('New drawing', (picked) => void make(picked))
          return
        }
        await make(agent)
      },
    })
    api.registerInputHook({
      id: 'picker',
      overlay: function DrawingPicker() {
        return <AgentPicker api={api} state={picker} />
      },
    })
    registerRecovered(api, picker)
  },
})
