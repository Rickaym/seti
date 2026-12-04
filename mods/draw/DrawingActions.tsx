import type { ModFilePlace, UiModApi } from '@seti/mod-api'
import { ImageDown, Maximize2, Send } from 'lucide-react'
import { useState } from 'react'
import { download, exportPicture, type ExcalidrawLib } from './canvas-scene.js'
import { exportName, sendPrompt } from './names.js'
import type { Scene } from './scene.js'

/** What the canvas shows now, and how to save it before it leaves. */
export interface Drawn {
  scene: () => Scene
  flush: () => Promise<void>
}

interface ActionsProps {
  api: UiModApi
  lib: ExcalidrawLib
  place: ModFilePlace
  drawn: Drawn
  full: boolean
  onFull: (full: boolean) => void
}

/** Sends the drawing to the agent as a picture and its path, with the user's note first. */
function SendDialog({
  api,
  lib,
  place,
  drawn,
  onClose,
}: Omit<ActionsProps, 'full' | 'onFull'> & { onClose: () => void }) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const { Button, Dialog, PlainTextarea } = api.kit
  const send = async () => {
    setBusy(true)
    try {
      await drawn.flush()
      const picture = exportName(place.path, 'png')
      const body = await exportPicture(lib, drawn.scene(), 'png')
      await api.agents.send(place.agent, sendPrompt(note, place, picture), [{ name: picture, body }])
      api.kit.succeed('Sent the drawing')
      onClose()
    } catch (e) {
      api.kit.fail('Could not send the drawing', api.kit.errorText(e))
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
      title="Send drawing"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <p className="text-sm text-muted-foreground">
          The agent gets a picture of the drawing and the path of its file.
        </p>
        <PlainTextarea
          aria-label="Note"
          placeholder="Note, such as what to build from it"
          value={note}
          rows={3}
          onChange={(event) => {
            setNote(event.target.value)
          }}
        />
        <Button type="submit" disabled={busy} className="self-end">
          <Send />
          Send
        </Button>
      </form>
    </Dialog>
  )
}

/** The drawing's export menu: a PNG or an SVG, downloaded through the browser. */
function ExportMenu({ api, lib, place, drawn }: Omit<ActionsProps, 'full' | 'onFull'>) {
  const { Button, Hint, DropdownMenu } = api.kit
  const save = async (kind: 'png' | 'svg') => {
    try {
      download(await exportPicture(lib, drawn.scene(), kind), place, kind)
    } catch (e) {
      api.kit.fail('Could not export the drawing', api.kit.errorText(e))
    }
  }
  return (
    <DropdownMenu.Root>
      <Hint text="Download the drawing as a picture">
        <DropdownMenu.Trigger asChild>
          <Button variant="outline" size="icon-sm" aria-label="Export">
            <ImageDown />
          </Button>
        </DropdownMenu.Trigger>
      </Hint>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onSelect={() => void save('png')}>PNG</DropdownMenu.Item>
        <DropdownMenu.Item onSelect={() => void save('svg')}>SVG</DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}

/** Send, Export and Full screen, in a bar above the canvas, which fits a phone's width too. */
export function DrawingActions(props: ActionsProps) {
  const { api, full, onFull } = props
  const [sending, setSending] = useState(false)
  const { Button, Hint, ToggleButton } = api.kit
  return (
    <div className="flex shrink-0 items-center justify-end gap-1.5 border-b border-border px-3 py-1.5">
      <Hint text="Send the drawing to the agent as a picture, with its path">
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Send to agent"
          onClick={() => {
            setSending(true)
          }}
        >
          <Send />
        </Button>
      </Hint>
      <ExportMenu {...props} />
      <ToggleButton
        pressed={full}
        onPressedChange={onFull}
        icon={<Maximize2 />}
        label="Full screen"
        iconOnly
        hint={full ? 'Back beside the chat' : 'Fill the screen with the drawing'}
      />
      {sending && (
        <SendDialog
          {...props}
          onClose={() => {
            setSending(false)
          }}
        />
      )}
    </div>
  )
}
