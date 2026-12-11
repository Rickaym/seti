import type { Locator, Page } from '@playwright/test'

/** The localStorage entry the Calm layout switch keeps in each browser. */
export const LAYOUT_KEY = 'seti.layout'

/** Chooses Calm in a page that has made no choice; a sandboxed page has no storage to keep it. */
export function chooseCalm(key: string): void {
  try {
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, 'calm')
    }
  } catch {
    // A sandboxed document draws no frame, so it needs no layout.
  }
}

/** Starts the page in the Calm layout unless the test has already chosen one. */
export async function startCalm(page: Page): Promise<void> {
  await page.addInitScript(chooseCalm, LAYOUT_KEY)
}

/** A theme token as the page resolves it, as a computed colour so values compare across spaces. */
export async function tokenColour(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const probe = document.createElement('span')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const colour = getComputedStyle(probe).color
    probe.remove()
    return colour
  }, token)
}

/** The font family an element is drawn in. */
export async function fontOf(locator: Locator): Promise<string> {
  return locator.evaluate((el) => getComputedStyle(el).fontFamily)
}

/** How many faces of the family the page loads for Latin text; none when it declares no such font. */
export async function facesLoaded(page: Page, family: string): Promise<number> {
  return page.evaluate(async (name) => (await document.fonts.load(`16px "${name}"`, 'Calm')).length, family)
}
