import type { UiModApi } from '@seti/mod-api'
import { Copy, EllipsisVertical, PenTool, Pencil, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { DrawingsClient } from './drawings-client.js'
import { NAME_MAX, type DrawingCard } from './drawings.js'
import { editedAgo } from './edited.js'

interface ListParts {
  api: UiModApi
  client: DrawingsClient
}

/** Runs a change to the list, saying so in a toast that stays when it fails. */
const attempt = (api: UiModApi, what: string, run: () => Promise<unknown>) => {
  run().catch((e: unknown) => {
    api.kit.fail(`Could not ${what}`, api.kit.errorText(e))
  })
}

function RenameField({ api, client, card, onDone }: ListParts & { card: DrawingCard; onDone: () => void }) {
  const [name, setName] = useState(card.name)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  const finish = (keep: boolean) => {
    onDone()
    if (keep && name.trim() !== '' && name !== card.name) {
      attempt(api, 'rename the drawing', async () => client.rename(card.id, name))
    }
  }
  return (
    <api.kit.Input
      ref={field}
      aria-label="Drawing name"
      value={name}
      maxLength={NAME_MAX}
      className="h-7"
      onChange={(event) => {
        setName(event.target.value)
      }}
      onBlur={() => {
        finish(true)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          finish(event.key === 'Enter')
        }
      }}
    />
  )
}

/** Deletes the drawing, with Undo in the toast, which brings it back as it was. */
function remove(api: UiModApi, client: DrawingsClient, card: DrawingCard) {
  attempt(api, 'delete the drawing', async () => {
    const kept = await client.remove(card.id)
    api.kit.toast(`Deleted ${card.name}`, {
      action: {
        label: 'Undo',
        onClick: () => {
          attempt(api, 'bring the drawing back', async () => client.create(kept))
        },
      },
    })
  })
}

function CardMenu({ api, client, card, onRename }: ListParts & { card: DrawingCard; onRename: () => void }) {
  const { Button, DropdownMenu } = api.kit
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`More for ${card.name}`}>
          <EllipsisVertical />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end">
        <DropdownMenu.Item onSelect={onRename}>
          <Pencil />
          Rename
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => {
            attempt(api, 'duplicate the drawing', async () => client.copy(card.id))
          }}
        >
          <Copy />
          Duplicate
        </DropdownMenu.Item>
        <DropdownMenu.Item
          onSelect={() => {
            remove(api, client, card)
          }}
        >
          <Trash2 />
          Delete
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  )
}

function Card({ api, client, card }: ListParts & { card: DrawingCard }) {
  const [renaming, setRenaming] = useState(false)
  return (
    <li aria-label={card.name} className="relative flex flex-col overflow-hidden rounded-md border border-border">
      <button
        type="button"
        aria-label={`Open ${card.name}`}
        className="flex h-28 items-center justify-center bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          client.show(card.id)
        }}
      >
        {card.preview === null ? (
          <PenTool aria-hidden className="size-6 text-muted-foreground" />
        ) : (
          <img alt="" src={card.preview} className="max-h-full max-w-full object-contain" />
        )}
      </button>
      <div className="flex items-center gap-1 border-t border-border px-2 py-1">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <RenameField
              api={api}
              client={client}
              card={card}
              onDone={() => {
                setRenaming(false)
              }}
            />
          ) : (
            <p className="truncate text-sm">{card.name}</p>
          )}
          <p className="truncate text-xs text-muted-foreground">Edited {editedAgo(card.updated_at)}</p>
        </div>
        <CardMenu
          api={api}
          client={client}
          card={card}
          onRename={() => {
            setRenaming(true)
          }}
        />
      </div>
    </li>
  )
}

/** The user's drawings, newest first, each with its preview, name and when it was edited. */
export function DrawingList({ api, client, cards }: ListParts & { cards: readonly DrawingCard[] | null }) {
  if (cards === null) {
    return <p className="p-4 text-sm text-muted-foreground">Loading...</p>
  }
  if (cards.length === 0) {
    return <p className="p-4 text-sm text-muted-foreground">No drawings yet. New drawing starts one.</p>
  }
  return (
    <ul aria-label="Drawings" className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3 overflow-auto p-3">
      {cards.map((card) => (
        <Card key={card.id} api={api} client={client} card={card} />
      ))}
    </ul>
  )
}
