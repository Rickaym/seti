import type { WirePage } from '@seti/shared'
import { apiGet } from '@/api'
import { refreshTasks } from '@/hooks/useTasks'
import { fadeIn } from '@/lib/motion'
import { cachedTranscript, cacheTranscript } from '@/lib/transcript-cache'
import { asEvents } from '@/lib/wire'

/** How often the page asks for the new agent's first message while the server writes it. */
const FIRST_ROW_POLL_MS = 250

/**
 * Loads the new agent's newest messages into the transcript cache once they hold the first one,
 * so its view opens on them at once, with no placeholder. Resolves false if it never got them.
 */
export async function warmTranscript(taskId: string, until: number, live: () => boolean): Promise<boolean> {
  while (live() && Date.now() < until) {
    const page = await apiGet<WirePage>(asEvents(`/tasks/${taskId}/messages`)).catch(() => null)
    if (page !== null && page.messages.length > 0) {
      cacheTranscript(taskId, { messages: page.messages, hasOlder: page.has_older }, null)
      return true
    }
    await new Promise((resolve) => setTimeout(resolve, FIRST_ROW_POLL_MS))
  }
  return false
}

/** Opens a transcript that never loaded as empty, so its view shows the first message, not a wait. */
export function openTranscript(taskId: string): void {
  if (cachedTranscript(taskId) === undefined) {
    cacheTranscript(taskId, { messages: [], hasOlder: false }, null)
  }
}

/**
 * Keeps a field focused while the start page's box gives way to the agent's, so a phone keeps
 * its keyboard up: a stand-in field takes focus where the box was, until `land` moves it on.
 */
export function holdFocus(field: HTMLElement | null): { land: (target: HTMLElement | null) => void } {
  if (field === null || document.activeElement !== field) {
    return { land: () => undefined }
  }
  const rect = field.getBoundingClientRect()
  const stand = document.createElement('textarea')
  stand.setAttribute('aria-hidden', 'true')
  stand.tabIndex = -1
  Object.assign(stand.style, {
    position: 'fixed',
    left: `${String(rect.left)}px`,
    top: `${String(rect.top)}px`,
    width: '1px',
    height: '1px',
    opacity: '0',
    fontSize: '16px',
    border: '0',
    padding: '0',
  })
  document.body.append(stand)
  stand.focus({ preventScroll: true })
  return {
    land: (target) => {
      target?.focus({ preventScroll: true })
      if (target instanceof HTMLTextAreaElement) {
        target.setSelectionRange(target.value.length, target.value.length)
      }
      stand.remove()
    },
  }
}

/** The parts of the agent's view the start page did not show, which fade in rather than pop. */
const ARRIVING = [
  '[data-testid="agent-header"] [data-slot="tools"]',
  '[data-testid="agent-header"] [data-slot="crumb"] h2 ~ *',
  '[data-testid="agent-header"] [data-slot="crumb"] > div ~ *',
  '[data-testid="message-box"] > :last-child > :not(:first-child)',
].join(', ')

/**
 * Once the agent's view has replaced the start page: fades in what is new and lands the focus.
 * The list is asked again, as its status may predate a first turn that ended meanwhile.
 */
export function arrive(focus: { land: (target: HTMLElement | null) => void }): void {
  refreshTasks()
  const main = document.querySelector('main')
  for (const part of main?.querySelectorAll(ARRIVING) ?? []) {
    fadeIn(part)
  }
  focus.land(main?.querySelector<HTMLElement>('[data-composer] textarea') ?? null)
}
