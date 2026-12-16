import type { Locator } from '@playwright/test'

/** How a settings row is built: its toggle, state, first action and the notes under it, in order. */
export interface RowShape {
  toggleFirst: boolean
  badge: string | null
  actionRoles: string[]
  notes: string[]
}

export async function rowShape(row: Locator): Promise<RowShape> {
  return row.evaluate((item) => {
    const head = item.firstElementChild
    const toggle = head?.firstElementChild
    const actions = head?.children.item(1)
    const controls = actions === null || actions === undefined ? [] : [...actions.querySelectorAll('button')]
    return {
      toggleFirst:
        toggle?.tagName === 'BUTTON' && toggle.hasAttribute('aria-expanded') !== toggle.hasAttribute('disabled'),
      badge: toggle?.querySelector('[data-slot="badge"]')?.textContent ?? null,
      actionRoles: controls.map((control) => control.getAttribute('role') ?? 'button'),
      notes: [...item.children].slice(1).map((note) => note.textContent.trim()),
    }
  })
}

/** Where a row's Sign in sits against the row, and how large it is. */
export async function signInPlace(row: Locator, signIn: Locator): Promise<{ left: number; height: number }> {
  const [outer, inner] = await Promise.all([row.boundingBox(), signIn.boundingBox()])
  return { left: Math.round((inner?.x ?? 0) - (outer?.x ?? 0)), height: Math.round(inner?.height ?? 0) }
}
