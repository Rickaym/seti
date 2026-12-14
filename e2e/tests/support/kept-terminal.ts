import type { Locator, Page } from '@playwright/test'

type Marked = Element & { setiMark?: string }

/** Tags the xterm element shown in `scope`, so a later look tells it from a new element. */
export async function markTerminal(scope: Locator, mark: string): Promise<void> {
  await scope.locator('.xterm').evaluate((element: Marked, name) => {
    Object.assign(element, { setiMark: name })
  }, mark)
}

/** The tag `markTerminal` left on the xterm element shown in `scope`, or null on a new element. */
export const terminalMark = async (scope: Locator): Promise<string | null> =>
  scope.locator('.xterm').evaluate((element: Marked) => element.setiMark ?? null)

/** The terminal sockets the page opens from now on, as their URLs. */
export function terminalSockets(page: Page): string[] {
  const opened: string[] = []
  page.on('websocket', (socket) => {
    if (socket.url().includes('/api/terminals/')) {
      opened.push(socket.url())
    }
  })
  return opened
}
