import type {
  ButtonHTMLAttributes,
  ComponentProps,
  ComponentType,
  HTMLAttributes,
  InputHTMLAttributes,
  KeyboardEvent as ReactKeyboardEvent,
  ReactElement,
  ReactNode,
  Ref,
} from 'react'
import type { ModIcon } from './ui.js'

/** Seti's own controls, so a bundled mod's views look and behave like the rest of Seti. */
export interface ModKit {
  Button: ComponentType<
    ButtonHTMLAttributes<HTMLButtonElement> & {
      variant?: 'outline' | 'ghost'
      size?: 'sm' | 'xs' | 'icon-sm' | 'icon-xs'
      /** Styles its one child, such as a link, as the button. */
      asChild?: boolean
    }
  >
  Input: ComponentType<ComponentProps<'input'>>
  /** Seti's text field, where Ctrl+F finds and replaces in its text as in every other field. */
  Textarea: ComponentType<ComponentProps<'textarea'>>
  /** The bare text area, without find, for plain text such as notes. */
  PlainTextarea: ComponentType<ComponentProps<'textarea'>>
  /** A tooltip on its one child, which says more than the child's one-or-two-word label. */
  Hint: ComponentType<{ text: ReactNode; slow?: boolean; children: ReactElement }>
  /** A binary mode as one pressed or unpressed button with an icon and a one-or-two-word label. */
  ToggleButton: ComponentType<{
    pressed: boolean
    onPressedChange: (pressed: boolean) => void
    icon: ReactElement
    label: string
    hint: ReactNode
    /** Shows the icon alone, keeping the label for screen readers. */
    iconOnly?: boolean
  }>
  CopyButton: ComponentType<{ text: string; label: string }>
  /** A value edited in place: Enter or leaving keeps it, Esc puts it back; null for no change. */
  InlineEdit: ComponentType<{
    value: string
    label: string
    onDone: (next: string | null) => void
    maxLength?: number
    /** Elements matching this may take focus without ending the edit. */
    keepFocusFrom?: string
    className?: string
  }>
  Markdown: ComponentType<{ text: string; className?: string }>
  /** A short uppercase label in a tone, as a PR row shows its CI state. */
  Tag: ComponentType<{ tone: 'success' | 'failure' | 'warning' | 'muted'; children: ReactNode }>
  /** An agent's reply as its transcript draws it: Markdown, file links and a copy button. */
  AgentText: ComponentType<{ text: string }>
  /** One quiet line of a transcript with its icon, such as a file read; `error` marks a failure. */
  Line: ComponentType<{ icon: ModIcon; error?: boolean; children: ReactNode }>
  /** The dot that marks something the user has not seen yet. */
  NewsDot: ComponentType<{ className?: string }>
  /** A failure toast, which stays until the user dismisses it. */
  fail: (title: string, description?: string) => void
  /** A short toast that something worked, such as a copy. */
  succeed: (title: string) => void
  /** Copies `text`, saying "<what> copied" unless `quiet`, or why it failed; true once copied. */
  copy: (text: string, what: string, quiet?: boolean) => Promise<boolean>
  /** Puts its children in the file viewer's header, beside Edit and Download. */
  ViewerActions: ComponentType<{ children: ReactNode }>
  /**
   * A quiet info mark for a note that needs no row of its own, such as how a view previews its
   * file: hover or focus shows `text`, a tap on a phone, and it is the mark's description.
   */
  InfoMark: ComponentType<{ label: string; text: string }>
  /**
   * A service's mark from Seti's set, such as `googlemeet` or `zoom`, in the text colour, or
   * `fallback` for a key the set lacks; hidden from screen readers, so name it where it sits.
   */
  ServiceIcon: ComponentType<{ icon: string | null; fallback: ModIcon; className?: string }>
  /**
   * A quiet line that writes its new text in when the text changes, while the old one fades;
   * `track` names the line, such as `<mod>.status`, so a remount is not a change.
   */
  ChangingText: ComponentType<{
    text: string | null
    track: string
    className?: string
    /** Wraps over two lines at most, instead of cutting the line to one. */
    twoLines?: boolean
    /** Shows the whole line on hover, for a line cut to fit. */
    hint?: boolean
  }>
  /** A panel opened from a trigger, such as a card's details; Esc or a click outside closes it. */
  Popover: ModPopover
  /** A settings section as MCP servers sit in: a title with a count and actions, folding its rows. */
  Section: ComponentType<{ title: string; count: number; actions?: ReactNode; children: ReactNode }>
  /**
   * A row of a settings list as MCP servers draw theirs, in a `ul` inside a `Section`: a toggle
   * holding `cells` (a name, a `StatusBadge` and a quiet line, in MCP's columns), `actions` at the
   * right and under it on a phone, `notes` below it, and `children` as its detail while `open`;
   * `open` is null for a row with nothing to unfold.
   */
  ListRow: ComponentType<{
    cells: ReactNode
    open: boolean | null
    onToggle?: () => void
    actions?: ReactNode
    notes?: ReactNode
    children?: ReactNode
  }>
  /** A line under a `ListRow`, lined up with its name; `flag` leads it as a warning chip. */
  RowNote: ComponentType<{ flag?: ReactNode; error?: string; className?: string; children?: ReactNode }>
  /** A connection's state in MCP servers' words: connected, needs auth, failed, pending, disabled. */
  StatusBadge: ComponentType<{ status: ModConnectionStatus }>
  /** Seti's on/off switch, as a settings row's actions hold it. */
  Switch: ComponentType<{
    checked: boolean
    onCheckedChange: (checked: boolean) => void
    'aria-label': string
    disabled?: boolean
  }>
  /** Seti's confirm dialog, as MCP servers' Remove asks; true once the user confirms. */
  useConfirm: () => (options: ModConfirm) => Promise<boolean>
  /** A file's bytes from a viewer's `url`, failing with Seti's reason when it refuses. */
  fetchRaw: (url: string, signal: AbortSignal) => Promise<Response>
  /** The message of anything thrown, for a failure line. */
  errorText: (error: unknown) => string
  /** Joins class names, letting later Tailwind classes win. */
  cn: (...classes: (string | false | null | undefined)[]) => string
  /** A dialog with a title, closed by Esc or a click outside. */
  Dialog: ComponentType<{
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    className?: string
    children: ReactNode
  }>
  /** A status bar item: its hint shows on hover and, on a phone, in the status sheet. */
  StatusItem: ComponentType<{
    label: string
    name?: string
    tooltip: ReactNode
    tone?: 'default' | 'muted'
    onClick?: () => void
    children: ReactNode
  }>
  /** A status item's hint, with a bold first line. */
  StatusHint: ComponentType<{ title: ReactNode; children?: ReactNode }>
  /** A menu on a trigger, with plain rows and a group of radio rows. */
  DropdownMenu: ModDropdownMenu
  /** A filtered list with a search field, as the palette and pickers use. */
  Command: ModCommandList
  /**
   * Where this device shows one floating window and whether it is open, kept under `key` (a key
   * of the mod's own, such as `seti.<mod>.window`); `size` is how large it first opens.
   */
  windowPlace: (key: string, size?: { width: number; height: number }) => ModWindowPlace
  /**
   * A window over the page, as a rail view opens one: its header drags it, its edges resize it,
   * and Esc inside closes it unless `escapeCloses` is false.
   */
  FloatingWindow: ComponentType<{
    title: string
    escapeCloses?: boolean
    place: ModWindowPlace
    onClose: () => void
    /** Drawn in the header in place of the title, such as tabs; the grip still drags the window. */
    header?: ReactNode
    children: ReactNode
  }>
  /** A toast that goes by itself, with an optional action such as Undo. */
  toast: (message: string, options?: { description?: string; action?: { label: string; onClick: () => void } }) => void
  /**
   * A section's page as Seti draws its own: the title with its icon and `actions`, a one-line
   * `description`, then the content in one scrolling column.
   */
  Page: ComponentType<{
    title: string
    icon: ModIcon
    description?: string
    actions?: ReactNode
    children: ReactNode
  }>
  /**
   * Seti's own Update for the newer release the update check found: a confirm step, progress and
   * the result. Where Seti cannot upgrade itself, or no newer release waits, it shows `fallback`.
   */
  SetiUpgrade: ComponentType<{ fallback: ReactNode }>
}

/** A connection's state as a `StatusBadge` shows it. */
export type ModConnectionStatus = 'connected' | 'needs-auth' | 'failed' | 'pending' | 'disabled'

/** What the confirm dialog asks: the one fact first, and the confirm button's label. */
export interface ModConfirm {
  title: string
  message: string
  confirmLabel: string
  /** Styles the confirm button as destructive, for an action that removes something. */
  destructive?: boolean
}

/** Whether a floating window is open on this device; Seti keeps where it sits too. */
export interface ModWindowPlace {
  subscribe: (listener: () => void) => () => void
  isOpen: () => boolean
  setOpen: (open: boolean) => void
}

export interface ModDropdownMenu {
  Root: ComponentType<{ modal?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }>
  Trigger: ComponentType<{ asChild?: boolean; children: ReactNode }>
  Content: ComponentType<{ align?: 'start' | 'center' | 'end'; className?: string; children: ReactNode }>
  Item: ComponentType<{ onSelect?: () => void; disabled?: boolean; className?: string; children: ReactNode }>
  Separator: ComponentType
  RadioGroup: ComponentType<{ value: string; onValueChange: (value: string) => void; children: ReactNode }>
  RadioItem: ComponentType<{ value: string; className?: string; children: ReactNode }>
}

export interface ModPopover {
  Root: ComponentType<{ open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }>
  Trigger: ComponentType<{ asChild?: boolean; children: ReactNode }>
  Content: ComponentType<{
    align?: 'start' | 'center' | 'end'
    side?: 'top' | 'right' | 'bottom' | 'left'
    className?: string
    children: ReactNode
  }>
}

export interface ModCommandList {
  Root: ComponentType<{
    shouldFilter?: boolean
    loop?: boolean
    label?: string
    className?: string
    onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void
    children: ReactNode
  }>
  Input: ComponentType<
    Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
      value?: string
      onValueChange?: (value: string) => void
      ref?: Ref<HTMLInputElement>
    }
  >
  List: ComponentType<{ className?: string; children: ReactNode }>
  Item: ComponentType<
    Omit<HTMLAttributes<HTMLDivElement>, 'onSelect'> & { value?: string; onSelect?: () => void; disabled?: boolean }
  >
  Empty: ComponentType<{ children: ReactNode }>
}
