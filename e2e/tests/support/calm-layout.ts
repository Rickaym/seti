import type { Locator, Page } from '@playwright/test'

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

/** The type an element is set in: size, line height, weight, spacing and family, to compare parts. */
export async function typeOf(locator: Locator): Promise<string> {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el)
    return [style.fontSize, style.lineHeight, style.fontWeight, style.letterSpacing, style.fontFamily].join(' | ')
  })
}

/** How many faces of the family the page loads for Latin text; none when it declares no such font. */
export async function facesLoaded(page: Page, family: string): Promise<number> {
  return page.evaluate(async (name) => (await document.fonts.load(`16px "${name}"`, 'Calm')).length, family)
}
