import type { Locator } from '@playwright/test'
import { expect } from './fixtures.js'

/** What a field inside a rounded box draws of its own: corners, border, outline, fill, shadow. */
async function ownFrame(field: Locator) {
  return field.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      radius: [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius].join(' '),
      border: style.borderTopWidth,
      outline: style.outlineStyle === 'none' ? '0px' : style.outlineWidth,
      background: style.backgroundColor,
      shadow: style.boxShadow.replace(/rgba\(0, 0, 0, 0\)[^,]*(,\s*)?/g, '').trim(),
    }
  })
}

/** Expects the field to draw nothing of its own, so the box around it has the only rounded edge. */
export async function expectFlat(field: Locator, where: string): Promise<void> {
  const frame = await ownFrame(field)
  expect(frame.radius, where).toBe('0px 0px 0px')
  expect(frame.border, where).toBe('0px')
  expect(frame.outline, where).toBe('0px')
  expect(frame.background, where).toBe('rgba(0, 0, 0, 0)')
  expect(frame.shadow.replace(/oklab\([^)]*\) 0px 0px 0px 0px,?\s*/g, '').trim(), where).toBe('')
}
