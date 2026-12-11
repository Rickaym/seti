import type { ModKit } from '@seti/mod-api'
import { ArrowLeft, ArrowRight, Ellipsis, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { PadTabStrip } from './PadTabStrip.js'
import type { PadTab } from './pad-index.js'
import type { PadTabs } from './pad-tabs.js'
import { PADS_MAX } from './pad-text.js'

interface BarProps {
  kit: ModKit
  tabs: PadTabs
  touch: boolean
  /** Drawn in the floating window's header, which has its own border, in place of its title. */
  inHeader: boolean
}

const AT_LIMIT = `${String(PADS_MAX)} pads is the most there can be. Close one to add another.`

/** Runs a pad change, keeping a failure on screen until the user dismisses it. */
const attempt = (kit: ModKit, title: string, run: () => Promise<unknown>) => {
  run().catch((error: unknown) => {
    kit.fail(title, kit.errorText(error))
  })
}

/** Closes a pad and offers Undo, which brings it back with its name, text and place. */
function closePad(kit: ModKit, tabs: PadTabs, pad: PadTab) {
  attempt(kit, 'Could not close the pad', async () => {
    const closed = await tabs.close(pad.id)
    kit.toast(`Deleted the pad ${pad.name}`, {
      action: {
        label: 'Undo',
        onClick: () => {
          attempt(kit, 'Could not bring the pad back', async () => tabs.restore(closed))
        },
      },
    })
  })
}

/** Asks before closing a pad that holds text, since closing deletes it. */
function CloseDialog({
  kit,
  pad,
  onClose,
  onCancel,
}: {
  kit: ModKit
  pad: PadTab | null
  onClose: (pad: PadTab) => void
  onCancel: () => void
}) {
  return (
    <kit.Dialog
      open={pad !== null}
      onOpenChange={(open) => {
        if (!open) {
          onCancel()
        }
      }}
      title="Close pad"
    >
      <p className="text-sm">
        Close {pad?.name}? This deletes the pad and its text; Undo brings it back for a few seconds.
      </p>
      <div className="mt-4 flex justify-end gap-2">
        <kit.Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </kit.Button>
        <kit.Button
          size="sm"
          onClick={() => {
            if (pad !== null) {
              onClose(pad)
            }
          }}
        >
          <Trash2 />
          Delete
        </kit.Button>
      </div>
    </kit.Dialog>
  )
}

interface MenuProps {
  kit: ModKit
  pads: readonly PadTab[]
  at: number
  touch: boolean
  onRename: () => void
  onMove: (at: number) => void
  onClose: () => void
}

/** What the open tab can do: rename, move a place either way, or close. */
function PadMenu({ kit, pads, at, touch, onRename, onMove, onClose }: MenuProps) {
  const { DropdownMenu } = kit
  return (
    <DropdownMenu.Root modal={false}>
      <kit.Hint text="Rename, move or close this pad">
        <DropdownMenu.Trigger asChild>
          <kit.Button
            variant="ghost"
            aria-label="Pad actions"
            data-pad-menu=""
            className={kit.cn('shrink-0 p-0', touch ? 'size-11' : 'size-8')}
            onFocus={(event) => {
              event.currentTarget.parentElement
                ?.querySelector<HTMLInputElement>('input[aria-label="Pad name"]')
                ?.focus()
            }}
          >
            <Ellipsis />
          </kit.Button>
        </DropdownMenu.Trigger>
      </kit.Hint>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onSelect={onRename}>
          <Pencil />
          Rename
        </DropdownMenu.Item>
        <DropdownMenu.Item
          disabled={at <= 0}
          onSelect={() => {
            onMove(at - 1)
          }}
        >
          <ArrowLeft />
          Move left
        </DropdownMenu.Item>
        <DropdownMenu.Item
          disabled={at >= pads.length - 1}
          onSelect={() => {
            onMove(at + 1)
          }}
        >
          <ArrowRight />
          Move right
        </DropdownMenu.Item>
        <DropdownMenu.Separator />
        <DropdownMenu.Item disabled={pads.length <= 1} onSelect={onClose}>
          <Trash2 />
          Close pad
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}

/** The tabs across the top of the pad, with New pad and the open tab's menu at the end. */
export function PadTabsBar({ kit, tabs, touch, inHeader }: BarProps) {
  const { pads, active } = useSyncExternalStore(tabs.subscribe, tabs.get)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [asking, setAsking] = useState<PadTab | null>(null)
  const at = pads.findIndex((pad) => pad.id === active)
  const current = pads[at]
  const move = (id: string, place: number) => {
    attempt(kit, 'Could not move the pad', async () => tabs.move(id, place))
  }
  const askClose = (pad: PadTab) => {
    if (tabs.store(pad.id).get().text.trim() === '') {
      closePad(kit, tabs, pad)
    } else {
      setAsking(pad)
    }
  }
  return (
    <>
      <div
        className={kit.cn(
          'flex min-w-0 items-stretch',
          inHeader ? 'h-full flex-1' : 'shrink-0 border-b border-border calm:px-2',
        )}
      >
        <PadTabStrip
          kit={kit}
          pads={pads}
          active={active}
          renaming={renaming}
          touch={touch}
          onSelect={(id) => {
            tabs.select(id)
          }}
          onRename={setRenaming}
          onRenamed={(id, name) => {
            attempt(kit, 'Could not rename the pad', async () => tabs.rename(id, name))
          }}
          onMove={move}
        />
        <kit.Hint text="Add a pad as a new tab">
          <kit.Button
            variant="ghost"
            aria-label="New pad"
            className={kit.cn('shrink-0 p-0', touch ? 'size-11' : 'size-8')}
            onClick={() => {
              if (pads.length >= PADS_MAX) {
                tabs.say(AT_LIMIT)
                return
              }
              tabs.say(null)
              attempt(kit, 'Could not add a pad', async () => tabs.add())
            }}
          >
            <Plus />
          </kit.Button>
        </kit.Hint>
        {current !== undefined && (
          <PadMenu
            kit={kit}
            pads={pads}
            at={at}
            touch={touch}
            onRename={() => {
              setRenaming(current.id)
            }}
            onMove={(place) => {
              move(current.id, place)
            }}
            onClose={() => {
              askClose(current)
            }}
          />
        )}
      </div>
      <CloseDialog
        kit={kit}
        pad={asking}
        onCancel={() => {
          setAsking(null)
        }}
        onClose={(pad) => {
          setAsking(null)
          closePad(kit, tabs, pad)
        }}
      />
    </>
  )
}
