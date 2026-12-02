import type { ModPasteRefusal, ModPasteResult } from '@seti/mod-api'

/** A terminal on screen, as a paste reaches it. */
export interface PasteTerminal {
  /** Types text into the shell as a paste, bracketed when the shell turned that on. */
  paste: (text: string) => void
  /** The shell turned on bracketed paste, so a pasted newline does not run a line. */
  bracketed: () => boolean
  open: () => boolean
  focus: () => void
}

const shown = new Map<string, PasteTerminal>()
let chosen: string | null = null

/** Lists a terminal while it shows; the returned function takes it out again. */
export function showPasteTerminal(id: string, terminal: PasteTerminal): () => void {
  shown.set(id, terminal)
  return () => {
    if (shown.get(id) === terminal) {
      shown.delete(id)
    }
  }
}

/** Marks the terminal the user focused or used the bar of, as the one a paste goes to. */
export function chooseTerminal(id: string): void {
  chosen = id
}

/** Focuses a terminal the user picked from its bar, so focus comes back to it after a dialog. */
export function focusTerminal(id: string): void {
  shown.get(id)?.focus()
}

/** The terminal the user last chose while it shows, else the only one showing. */
export function pasteTarget(): string | null {
  if (chosen !== null && shown.has(chosen)) {
    return chosen
  }
  const [only, ...more] = shown.keys()
  return more.length === 0 ? (only ?? null) : null
}

const REFUSALS: Record<ModPasteRefusal, string> = {
  gesture: 'A paste goes in only from your own click or key press',
  target: 'That terminal is not the one you are working in',
  closed: 'The terminal is not connected',
  lines: 'This shell would run each line as it lands, so several lines do not paste here',
  control: 'The text holds control characters, which a paste never sends',
  empty: 'There is nothing to paste',
}

const refuse = (reason: ModPasteRefusal): ModPasteResult => ({ pasted: false, reason, message: REFUSALS[reason] })

// eslint-disable-next-line no-control-regex -- finds the control characters a paste refuses
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u

/** The text as it lands: Unix line ends and nothing after the last character, so nothing runs. */
export const pasteText = (text: string): string => text.replace(/\r\n?/g, '\n').trimEnd()

/** Whether the page is handling the user's own click or key press right now. */
const userActing = (): boolean => 'userActivation' in navigator && navigator.userActivation.isActive

/**
 * Puts text at the prompt of the terminal the user works in, never pressing Enter. Only a click
 * or key press of the user's reaches it, so no timer, agent or EA message can type into a shell.
 */
export function pasteIntoTerminal(id: string, text: string, acting = userActing()): ModPasteResult {
  const clean = pasteText(text)
  const terminal = shown.get(id)
  if (!acting) {
    return refuse('gesture')
  }
  if (terminal === undefined || pasteTarget() !== id) {
    return refuse('target')
  }
  if (clean === '') {
    return refuse('empty')
  }
  if (CONTROL.test(clean)) {
    return refuse('control')
  }
  if (!terminal.open()) {
    return refuse('closed')
  }
  if (clean.includes('\n') && !terminal.bracketed()) {
    return refuse('lines')
  }
  terminal.paste(clean)
  terminal.focus()
  return { pasted: true }
}
