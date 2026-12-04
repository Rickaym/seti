import type { ModWindowPlace, UiModApi } from '@seti/mod-api'
import { Plus, X } from 'lucide-react'
import { Suspense, useEffect, useSyncExternalStore, type ComponentType } from 'react'
import { DrawingList } from './DrawingList.js'
import type { DrawingsClient } from './drawings-client.js'
import { newDrawing } from './new-drawing.js'

export interface SurfaceParts {
  api: UiModApi
  client: DrawingsClient
  place: ModWindowPlace
  /** One drawing on its canvas, loaded with the library the first time one opens. */
  Canvas: ComponentType<{ id: string }>
}

function Body({ api, client, place, Canvas }: SurfaceParts) {
  const shown = useSyncExternalStore(client.subscribe, client.shown)
  const cards = useSyncExternalStore(client.subscribe, client.list)
  useEffect(() => {
    void client.refresh().catch((e: unknown) => {
      api.kit.fail('Could not list your drawings', api.kit.errorText(e))
    })
  }, [api, client])
  if (shown !== null) {
    return (
      <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Loading the canvas...</p>}>
        <Canvas id={shown} />
      </Suspense>
    )
  }
  const { Button } = api.kit
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-1.5">
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">Yours alone, until you send one</span>
        <Button size="sm" onClick={() => void newDrawing({ api, client, place })}>
          <Plus />
          New drawing
        </Button>
      </div>
      <DrawingList api={api} client={client} cards={cards} />
    </div>
  )
}

/**
 * The user's drawings while open: a window beside the chat, terminal or grid on a wide screen,
 * as the pad opens; the whole screen on a narrow one.
 */
export function DrawingsSurface(props: SurfaceParts) {
  const { api, place } = props
  const open = useSyncExternalStore(place.subscribe, place.isOpen)
  const narrow = useSyncExternalStore(api.app.narrow.subscribe, api.app.narrow.get)
  if (!open) {
    return null
  }
  const close = () => {
    place.setOpen(false)
  }
  if (narrow) {
    return (
      <section aria-label="Drawings" className="fixed inset-0 z-50 flex flex-col bg-background">
        <div className="flex h-11 shrink-0 items-center border-b border-border px-3">
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium">Drawings</h2>
          <api.kit.Button variant="ghost" size="icon-sm" aria-label="Close drawings" onClick={close}>
            <X />
          </api.kit.Button>
        </div>
        <Body {...props} />
      </section>
    )
  }
  const { FloatingWindow } = api.kit
  return (
    <FloatingWindow title="Drawings" escapeCloses={false} place={place} onClose={close}>
      <div className="seti-draw-window flex min-h-0 flex-1 flex-col">
        <Body {...props} />
      </div>
    </FloatingWindow>
  )
}
