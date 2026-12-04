import type { UiModApi } from '@seti/mod-api'
import { ImageDown, Maximize2, Send } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ChosenAgent } from './agent-choice.js'
import type { Drawn } from './canvas-context.js'
import { download, exportPicture, type ExcalidrawLib } from './canvas-scene.js'

interface Parts {
  api: UiModApi
  lib: ExcalidrawLib
  drawn: Drawn
}

interface SendProps extends Parts {
  agent: ChosenAgent
  /** The picture's name, such as arch.png. */
  picture: string
  prompt: (note: string, picture: string) => string
  onClose: () => void
}

/** Sends the drawing to one agent as a picture, with the user's note first. */
export function SendDialog({ api, lib, drawn, agent, picture, prompt, onClose }: SendProps) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const { Button, Dialog, PlainTextarea } = api.kit
  const send = async () => {
    setBusy(true)
    try {
      await drawn.flush()
      const body = await exportPicture(lib, drawn.scene(), 'png')
      await api.agents.send(agent.id, prompt(note, picture), [{ name: picture, body }])
      api.kit.succeed(`Sent the drawing to ${agent.title}`)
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
      title={`Send to ${agent.title}`}
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
      >
        <p className="text-sm text-muted-foreground">The agent gets a picture of the drawing in its chat.</p>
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
export function ExportMenu({ api, lib, drawn, name }: Parts & { name: string }) {
  const { Button, Hint, DropdownMenu } = api.kit
  const save = async (kind: 'png' | 'svg') => {
    try {
      download(await exportPicture(lib, drawn.scene(), kind), name, kind)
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

/** Full screen as a toggle: the canvas fills the window, or goes back where it was. */
export function FullToggle({ api, full, onFull }: { api: UiModApi; full: boolean; onFull: (full: boolean) => void }) {
  return (
    <api.kit.ToggleButton
      pressed={full}
      onPressedChange={onFull}
      icon={<Maximize2 />}
      label="Full screen"
      iconOnly
      hint={full ? 'Back where it was' : 'Fill the screen with the drawing'}
    />
  )
}

interface BarButtonProps {
  api: UiModApi
  label: string
  hint: string
  onClick: () => void
  children: ReactNode
}

/** An icon button with its name in a tooltip, as the bar above the canvas holds them. */
export function BarButton({ api, label, hint, onClick, children }: BarButtonProps) {
  const { Button, Hint } = api.kit
  return (
    <Hint text={hint}>
      <Button variant="outline" size="icon-sm" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </Hint>
  )
}

/** The bar above the canvas; it fits a phone's width too. */
export function ActionBar({ start, children }: { start?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-1.5">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{start}</div>
      {children}
    </div>
  )
}
