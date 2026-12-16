import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import type { LineNote } from '@/lib/line-notes'
import { cn } from '@/lib/utils'
import { focusNote, lineId, showLine } from '@/panels/tasks/markup/line-scroll'
import type { LineNotes } from '@/panels/tasks/markup/useLineNotes'

const lineOf = (target: EventTarget | null): number | null => {
  const row = target instanceof Element ? target.closest<HTMLElement>('[data-line]') : null
  return row === null ? null : Number(row.dataset.line)
}

const noted = (notes: readonly LineNote[], line: number) => notes.some((note) => line >= note.from && line <= note.to)

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 20, PageUp: -20 }

/** How far a key moves the pick, Home and End going to either end; 0 for other keys. */
function stepOf(key: string, total: number): number {
  if (key === 'Home' || key === 'End') {
    return key === 'Home' ? -total : total
  }
  return STEPS[key] ?? 0
}

/**
 * The file's lines, numbered, as one list to pick from: click or tap a line, shift-click or drag
 * for a run, a second tap after one line on a touch screen, or the arrow keys with Shift.
 */
export function LineList({
  name,
  lines,
  state,
  list,
}: {
  name: string
  lines: readonly string[]
  state: LineNotes
  list: RefObject<HTMLDivElement | null>
}) {
  const dragging = useRef(false)
  const { range } = state

  const onPointerDown = (e: PointerEvent) => {
    const line = lineOf(e.target)
    if (line === null || e.pointerType !== 'mouse' || e.button !== 0) {
      return
    }
    e.preventDefault()
    list.current?.focus()
    dragging.current = true
    state.pick(line, e.shiftKey)
  }

  const onPointerMove = (e: PointerEvent) => {
    const line = lineOf(e.target)
    if (dragging.current && line !== null && e.buttons === 1) {
      state.pick(line, true)
    }
  }

  const onPointerUp = (e: PointerEvent) => {
    const line = lineOf(e.target)
    if (e.pointerType !== 'mouse' && line !== null) {
      state.tap(line)
    } else if (dragging.current) {
      focusNote()
    }
    dragging.current = false
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && range !== null) {
      e.preventDefault()
      focusNote()
      return
    }
    const by = stepOf(e.key, lines.length)
    if (by === 0) {
      return
    }
    e.preventDefault()
    showLine(list, state.step(by, e.shiftKey, lines.length))
  }

  const active = range === null ? undefined : lineId(range.to)
  return (
    <div
      ref={list}
      role="listbox"
      tabIndex={0}
      aria-label={`Lines of ${name}`}
      aria-multiselectable
      aria-activedescendant={active}
      className="focus-ring-inset min-h-0 overflow-auto rounded-lg py-1 font-mono text-meta ring-1 ring-border select-none max-sm:max-h-[45dvh] sm:max-h-[calc(100dvh-17rem)]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        dragging.current = false
      }}
      onKeyDown={onKeyDown}
    >
      {lines.map((text, i) => {
        const line = i + 1
        const picked = range !== null && line >= range.from && line <= range.to
        return (
          <div
            key={line}
            id={lineId(line)}
            role="option"
            aria-selected={picked}
            data-line={line}
            className={cn(
              'flex cursor-pointer border-l-2 border-transparent hover:bg-muted pointer-coarse:py-1',
              noted(state.notes, line) && 'border-primary',
              picked && 'bg-accent text-accent-foreground hover:bg-accent',
            )}
          >
            <span className="w-12 shrink-0 pr-3 text-right text-muted-foreground tabular-nums">{line}</span>
            <span className="min-w-0 pr-3 break-all whitespace-pre-wrap">{text === '' ? ' ' : text}</span>
          </div>
        )
      })}
    </div>
  )
}
