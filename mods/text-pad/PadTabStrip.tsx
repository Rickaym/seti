import type { ModKit } from '@seti/mod-api'
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { PadTab } from './pad-index.js'
import { NAME_MAX } from './pad-text.js'

export interface StripProps {
  kit: ModKit
  pads: readonly PadTab[]
  active: string | null
  /** The pad whose name shows as a field, or null. */
  renaming: string | null
  /** Sized for fingers, as in the phone's drawer. */
  touch: boolean
  onSelect: (id: string) => void
  onRename: (id: string | null) => void
  onRenamed: (id: string, name: string) => void
  onMove: (id: string, at: number) => void
}

interface RenameProps {
  kit: ModKit
  pad: PadTab
  touch: boolean
  onDone: (name: string | null) => void
}

/** A pad's new name in place of its tab: Enter or leaving the field keeps it, Esc does not. */
function RenameField({ kit, pad, touch, onDone }: RenameProps) {
  const [name, setName] = useState(pad.name)
  const field = useRef<HTMLInputElement>(null)
  const done = useRef(false)
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])
  useEffect(() => {
    const input = field.current
    if (input === null) {
      return undefined
    }
    // Esc stops here, before the floating window's own listener closes the window.
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        if (!done.current) {
          done.current = true
          onDone(null)
        }
      }
    }
    input.addEventListener('keydown', cancel)
    return () => {
      input.removeEventListener('keydown', cancel)
    }
  }, [onDone])
  const finish = (value: string) => {
    if (!done.current) {
      done.current = true
      onDone(value)
    }
  }
  return (
    <kit.Input
      ref={field}
      aria-label="Pad name"
      data-pad-rename=""
      value={name}
      maxLength={NAME_MAX}
      className={kit.cn('my-1 w-36 shrink-0', touch ? 'h-9' : 'h-6 text-xs md:text-xs')}
      onChange={(event) => {
        setName(event.target.value)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          finish(name)
        }
      }}
      onBlur={(event) => {
        // The menu hands focus back to its button as it closes; the field takes it back.
        if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.closest('[data-pad-menu]') !== null) {
          event.currentTarget.focus()
          return
        }
        finish(name)
      }}
    />
  )
}

/** Keeps the open tab in view as tabs scroll sideways, without scrolling anything around them. */
function useActiveInView(strip: RefObject<HTMLDivElement | null>, active: string | null, count: number) {
  useEffect(() => {
    const row = strip.current
    const tab = active === null ? null : row?.querySelector<HTMLElement>(`[data-pad="${CSS.escape(active)}"]`)
    if (row === null || tab === null || tab === undefined) {
      return
    }
    const right = tab.offsetLeft + tab.offsetWidth
    if (tab.offsetLeft < row.scrollLeft) {
      row.scrollTo({ left: tab.offsetLeft })
    } else if (right > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: right - row.clientWidth })
    }
  }, [strip, active, count])
}

interface TabProps {
  kit: ModKit
  pad: PadTab
  at: number
  selected: boolean
  touch: boolean
  /** Tells the strip which tab a drag carries, null once it ends. */
  onDrag: (id: string | null) => void
  /** Moves the dragged tab here; answers whether a drag is under way. */
  onDropHere: (at: number, commit: boolean) => boolean
  onSelect: (id: string) => void
  onRename: (id: string) => void
  onStep: (event: KeyboardEvent<HTMLButtonElement>) => void
}

/** One tab, its full name in a tooltip; a double-click renames it, and a desktop drags it. */
function PadTabButton({ kit, pad, at, selected, touch, onDrag, onDropHere, onSelect, onRename, onStep }: TabProps) {
  return (
    <kit.Hint text={pad.name}>
      <button
        type="button"
        role="tab"
        data-pad={pad.id}
        aria-selected={selected}
        tabIndex={selected ? 0 : -1}
        draggable={!touch}
        className={kit.cn(
          'max-w-40 shrink-0 truncate border-b-2 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
          touch ? 'h-11 px-4 text-sm' : 'h-full px-3 text-xs',
          selected
            ? 'border-primary text-foreground'
            : 'border-transparent text-muted-foreground hover:text-foreground',
        )}
        onKeyDown={onStep}
        onClick={() => {
          onSelect(pad.id)
        }}
        onDoubleClick={() => {
          onRename(pad.id)
        }}
        onDragStart={() => {
          onDrag(pad.id)
        }}
        onDragOver={(event) => {
          if (onDropHere(at, false)) {
            event.preventDefault()
          }
        }}
        onDrop={() => {
          onDropHere(at, true)
        }}
        onDragEnd={() => {
          onDrag(null)
        }}
      >
        {pad.name}
      </button>
    </kit.Hint>
  )
}

/** The pads as a row of tabs that scrolls sideways; the arrow keys move between them. */
export function PadTabStrip({ kit, pads, active, renaming, touch, onSelect, onRename, onRenamed, onMove }: StripProps) {
  const strip = useRef<HTMLDivElement>(null)
  const dragging = useRef<string | null>(null)
  useActiveInView(strip, active, pads.length)
  const step = (event: KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    const next = by === undefined ? undefined : pads[pads.findIndex((pad) => pad.id === active) + by]
    if (next !== undefined) {
      event.preventDefault()
      onSelect(next.id)
      strip.current?.querySelector<HTMLElement>(`[data-pad="${CSS.escape(next.id)}"]`)?.focus()
    }
  }
  return (
    <div
      ref={strip}
      role="tablist"
      aria-label="Pads"
      className="relative flex min-w-0 flex-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
    >
      {pads.map((pad, at) =>
        pad.id === renaming ? (
          <RenameField
            key={pad.id}
            kit={kit}
            pad={pad}
            touch={touch}
            onDone={(name) => {
              onRename(null)
              if (name !== null && name.trim() !== pad.name) {
                onRenamed(pad.id, name)
              }
            }}
          />
        ) : (
          <PadTabButton
            key={pad.id}
            kit={kit}
            pad={pad}
            at={at}
            selected={pad.id === active}
            touch={touch}
            onDrag={(id) => {
              dragging.current = id
            }}
            onDropHere={(place, commit) => {
              const carried = dragging.current
              if (commit && carried !== null && carried !== pad.id) {
                onMove(carried, place)
              }
              if (commit) {
                dragging.current = null
              }
              return carried !== null
            }}
            onSelect={onSelect}
            onRename={onRename}
            onStep={step}
          />
        ),
      )}
    </div>
  )
}
