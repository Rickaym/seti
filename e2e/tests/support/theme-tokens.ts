import type { Locator, Page } from '@playwright/test'

/** A colour token as the browser resolves it under the current theme, in computed form. */
export const tokenColour = async (page: Page, token: string): Promise<string> =>
  page.evaluate((name) => {
    const probe = document.createElement('div')
    probe.style.color = `var(${name})`
    document.body.append(probe)
    const value = getComputedStyle(probe).color
    probe.remove()
    return value
  }, token)

/** The computed background and text colours of an element. */
export const surfaceOf = async (element: Locator): Promise<{ background: string; text: string }> =>
  element.evaluate((node) => {
    const style = getComputedStyle(node)
    return { background: style.backgroundColor, text: style.color }
  })
