/** The header height every phone page shares, the way back and the actions inside it. */
export const PAGE_BAR_PX = 56

/** The page title's size and weight, the subheading step of the type scale. */
export const PAGE_TITLE_TYPE = '18px 600'

/**
 * Runs in the page: each phone page header shorter than the shared height, each visible title
 * in one not set in the page title type and heading face, and a page that scrolls sideways.
 */
export function pageBarProblems({ height, type }: { height: number; type: string }): string[] {
  const probe = document.createElement('span')
  probe.style.fontFamily = 'var(--font-heading)'
  document.body.append(probe)
  const face = getComputedStyle(probe).fontFamily
  probe.remove()
  const problems: string[] = []
  for (const bar of Array.from(document.querySelectorAll('[data-slot="page-bar"]'))) {
    if (!bar.checkVisibility({ visibilityProperty: true })) {
      continue
    }
    const tall = bar.getBoundingClientRect().height
    if (tall < height - 0.5) {
      problems.push(`page bar ${String(Math.round(tall))}px tall, not ${String(height)}px`)
    }
    for (const title of Array.from(bar.querySelectorAll('h1, h2, [data-workspace-switcher]'))) {
      const box = title.getBoundingClientRect()
      if (box.width < 2 || box.height < 2) {
        continue
      }
      const style = getComputedStyle(title)
      const set = `${style.fontSize} ${style.fontWeight}`
      if (set !== type || style.fontFamily !== face) {
        problems.push(`page title "${title.textContent.trim().slice(0, 30)}" set at ${set} ${style.fontFamily}`)
      }
    }
  }
  const page = document.documentElement
  if (page.scrollWidth > page.clientWidth) {
    problems.push(`page scrolls sideways: ${String(page.scrollWidth)} > ${String(page.clientWidth)}`)
  }
  return problems
}
