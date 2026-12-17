import type { APIRequestContext, Page } from '@playwright/test'
import { expect } from './fixtures.js'

/** The themes Seti bundles, each with the flavour and accent it falls back to. */
export const BUNDLED_THEMES = ['default', 'catppuccin.catppuccin', 'claude-theme.claude'] as const

export async function chooseTheme(request: APIRequestContext, id: string, look = 'calm'): Promise<void> {
  const theme = { id, flavour: null, accent: null, look }
  expect((await request.put('/api/user', { data: { theme } })).ok()).toBe(true)
}

/** The WCAG contrast of two theme tokens as the page draws them. */
export async function tokenContrast(page: Page, fg: string, bg: string): Promise<number> {
  return page.evaluate(
    ({ a, b }) => {
      const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const probe = document.createElement('span')
      document.body.append(probe)
      const luminance = (token: string) => {
        probe.style.color = `var(${token})`
        if (context === null) {
          return 0
        }
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = getComputedStyle(probe).color
        context.fillRect(0, 0, 1, 1)
        const [r = 0, g = 0, bl = 0] = [...context.getImageData(0, 0, 1, 1).data].map((v) => {
          const c = v / 255
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl
      }
      const [la, lb] = [luminance(a), luminance(b)]
      probe.remove()
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    },
    { a: fg, b: bg },
  )
}
