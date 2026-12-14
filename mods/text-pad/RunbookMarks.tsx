import type { ModKit } from '@seti/mod-api'
import { Fragment, useLayoutEffect, useRef, useState, type ComponentProps, type Ref, type RefObject } from 'react'
import { commandParts, partPastes, placeholders, type CommandPart } from './runbook-blanks.js'

const MARK = 'rounded-sm bg-primary/20 text-inherit'

/** A command with its blanks marked: as typed, or with `values` as it will paste. */
export function MarkedCommand({
  parts,
  values,
}: {
  parts: readonly CommandPart[]
  values?: Readonly<Record<string, string>>
}) {
  let offset = 0
  return parts.map((part) => {
    const at = offset
    offset += part.text.length
    const text = values === undefined ? part.text : partPastes(part, values)
    return part.blank === null ? (
      <Fragment key={at}>{text}</Fragment>
    ) : (
      <mark key={at} data-blank={part.blank} className={MARK}>
        {text}
      </mark>
    )
  })
}

const FIELD = 'min-h-24 font-mono text-xs [grid-area:1/1]'

/** What sets where the field's text wraps, which Seti's styles may change for fields alone. */
const COPIED = [
  'font-size',
  'line-height',
  'letter-spacing',
  'word-spacing',
  'font-variant-ligatures',
  'font-feature-settings',
  'tab-size',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
] as const

/** Lays the copy's text out as the field's, scrolled alike. */
function copyLayout(copy: HTMLElement, field: HTMLTextAreaElement): void {
  const computed = getComputedStyle(field)
  for (const name of COPIED) {
    copy.style.setProperty(name, computed.getPropertyValue(name))
  }
  copy.scrollTo({ top: field.scrollTop })
}

/** A ref for the copy over `field`, kept laid out as the field as it resizes or scrolls. */
function useCopiedLayout(field: HTMLTextAreaElement | null): RefObject<HTMLDivElement | null> {
  const copy = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = copy.current
    if (field === null || element === null) {
      return undefined
    }
    const sync = () => {
      copyLayout(element, field)
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(field)
    field.addEventListener('scroll', sync)
    return () => {
      observer.disconnect()
      field.removeEventListener('scroll', sync)
    }
  }, [field])
  return copy
}

type CommandFieldProps = Omit<ComponentProps<'textarea'>, 'value' | 'className' | 'ref'> & {
  kit: ModKit
  value: string
  /** The box around the field, such as for focusing the field once it shows. */
  boxRef?: Ref<HTMLDivElement>
}

/**
 * The command's text field, with what will ask for a value marked as it is typed: a see-through
 * copy of the text, wrapped alike, lies over the field and paints the marks.
 */
export function CommandField({ kit, value, boxRef, ...props }: CommandFieldProps) {
  const [field, setField] = useState<HTMLTextAreaElement | null>(null)
  const copy = useCopiedLayout(field)
  const names = placeholders(value)
  return (
    <div ref={boxRef} className="flex flex-col gap-1">
      <div className="grid">
        <kit.PlainTextarea {...props} ref={setField} value={value} className={FIELD} />
        <div
          ref={copy}
          aria-hidden
          data-testid="command-marks"
          className={kit.cn(
            FIELD,
            'pointer-events-none overflow-hidden border border-transparent px-2.5 py-2 break-words whitespace-pre-wrap text-transparent select-none',
          )}
        >
          <MarkedCommand parts={commandParts(value)} />{' '}
        </div>
      </div>
      <p aria-live="polite" className="text-meta text-muted-foreground">
        {names.length > 0 ? (
          <>
            Asks for: <span className="font-mono text-foreground">{names.join(', ')}</span>
          </>
        ) : (
          <>
            No blanks. <span className="font-mono">{'<name>'}</span> or <span className="font-mono">{'{{name}}'}</span>{' '}
            asks each time; <span className="font-mono">{'\\<name>'}</span> stays as typed.
          </>
        )}
      </p>
    </div>
  )
}
