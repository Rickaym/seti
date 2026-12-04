import { defineMod, type ModFileViewProps, type ModViewProps, type ModWindowPlace, type UiModApi } from '@seti/mod-api'
import { PenTool } from 'lucide-react'
import { lazy, useSyncExternalStore } from 'react'
import { DrawingsSurface } from './DrawingsSurface.js'
import { DrawingsClient } from './drawings-client.js'
import { newDrawing } from './new-drawing.js'
import { ownFontsOnly } from './own-fonts.js'
import manifest from './seti-mod.json' with { type: 'json' }

/** How large the drawings window first opens, beside the rail. */
const WINDOW_SIZE = { width: 760, height: 560 }

/** Excalidraw fetches its fonts from here; the fonts asset folder sits under it. */
const fontBase = (api: UiModApi) => api.assetUrl('fonts').replace(/fonts\/$/, '')

/** Excalidraw and its styles, loaded once, the first time a drawing opens. */
async function loadLibrary(api: UiModApi) {
  Object.assign(window, { EXCALIDRAW_ASSET_PATH: fontBase(api) })
  const [lib] = await Promise.all([
    import('@excalidraw/excalidraw'),
    // eslint-disable-next-line import-x/no-unresolved -- the package exports its CSS for Vite's conditions only
    import('@excalidraw/excalidraw/index.css'),
  ])
  return lib
}

async function fileViewer(api: UiModApi, client: DrawingsClient) {
  const [{ FileDrawing }, lib] = await Promise.all([import('./FileDrawing.js'), loadLibrary(api)])
  return function Drawing(file: ModFileViewProps) {
    return <FileDrawing api={api} lib={lib} client={client} file={file} />
  }
}

async function ownCanvas(api: UiModApi, client: DrawingsClient) {
  const [{ OwnDrawing }, lib] = await Promise.all([import('./OwnDrawing.js'), loadLibrary(api)])
  return function Canvas({ id }: { id: string }) {
    return <OwnDrawing api={api} lib={lib} client={client} id={id} />
  }
}

/** The rail's Drawings icon, or the menu drawer's Drawings row: each opens the drawings. */
const drawingsView = (api: UiModApi, place: ModWindowPlace) =>
  function Drawings({ layout }: ModViewProps) {
    const open = useSyncExternalStore(place.subscribe, place.isOpen)
    const { Button, Hint, cn } = api.kit
    const toggle = () => {
      place.setOpen(!open)
    }
    if (layout === 'rail') {
      return (
        <Hint text="Drawings">
          <Button
            variant="ghost"
            aria-label="Drawings"
            aria-pressed={open}
            className={cn(
              'size-9 p-0',
              open ? 'bg-primary text-primary-foreground hover:bg-primary/90' : 'text-foreground/70',
            )}
            onClick={toggle}
          >
            <PenTool className="size-[18px]" />
          </Button>
        </Hint>
      )
    }
    return (
      <Button variant="ghost" className="w-full justify-start" onClick={toggle}>
        <PenTool />
        Drawings
      </Button>
    )
  }

/** The user's own drawings, kept in Seti like the pad's notes, in a window beside the work. */
export const drawUi = defineMod({
  manifest,
  ui: (api) => {
    api.onDispose(ownFontsOnly())
    const client = new DrawingsClient(api)
    const place = api.kit.windowPlace('seti.draw.window', WINDOW_SIZE)
    const Canvas = lazy(async () => ({ default: await ownCanvas(api, client) }))
    api.registerFileViewer({ id: 'drawing', load: async () => fileViewer(api, client) })
    api.registerView({ id: 'drawings', view: drawingsView(api, place) })
    api.registerCommand({
      id: 'open',
      icon: PenTool,
      run: () => {
        place.setOpen(!place.isOpen())
      },
    })
    api.registerCommand({ id: 'new', icon: PenTool, run: async () => newDrawing({ api, client, place }) })
    api.registerInputHook({
      id: 'surface',
      overlay: function Surface() {
        return <DrawingsSurface api={api} client={client} place={place} Canvas={Canvas} />
      },
    })
  },
})
