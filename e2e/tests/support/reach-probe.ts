/** Everything a person can press, type into or pick, as one selector. */
export const CONTROLS = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  ...[
    'button',
    'link',
    'checkbox',
    'radio',
    'switch',
    'tab',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'combobox',
    'slider',
    'spinbutton',
    'textbox',
    'searchbox',
    'treeitem',
  ].map((role) => `[role="${role}"]`),
].join(',')

/** What the reach probe checks and which elements each rule exempts, as one selector per rule. */
export interface ReachProbe {
  controls: string
  /** Phone projects also hold every target to `minTarget` on both sides. */
  targets: boolean
  minTarget: number
  exempt: { name: string; target: string; scroll: string }
}

/** Runs in the page: each visible control without an accessible name or too small for a finger. */
export function reachProblems({ controls, targets, minTarget, exempt }: ReachProbe): string[] {
  const FROM_CONTENT = new Set([
    'button',
    'link',
    'checkbox',
    'radio',
    'switch',
    'tab',
    'treeitem',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
  ])
  const styles = new Map<Element, CSSStyleDeclaration>()
  const style = (el: Element): CSSStyleDeclaration => {
    const known = styles.get(el)
    if (known !== undefined) {
      return known
    }
    const fresh = getComputedStyle(el)
    styles.set(el, fresh)
    return fresh
  }
  const px = (value: string) => {
    const n = Number.parseFloat(value)
    return Number.isNaN(n) ? 0 : n
  }
  const exempted = (el: Element, selector: string) => selector !== '' && el.closest(selector) !== null
  const tagOf = (el: Element) => {
    const role = el.getAttribute('role')
    const label = el.getAttribute('aria-label') ?? el.getAttribute('data-slot') ?? el.getAttribute('data-testid')
    const parts = [el.tagName.toLowerCase(), role === null ? '' : `role=${role}`, label === null ? '' : `"${label}"`]
    return `<${parts.filter((part) => part !== '').join(' ')}>`
  }
  const describe = (el: Element) => {
    const text = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40)
    const where = el.parentElement?.closest('[aria-label],[data-slot],[data-testid],[role="dialog"]') ?? null
    return [tagOf(el), text === '' ? '' : `"${text}"`, where === null ? '' : `in ${tagOf(where)}`]
      .filter((part) => part !== '')
      .join(' ')
  }
  const shown = (el: Element) => {
    const box = el.getBoundingClientRect()
    return (
      box.width > 0 &&
      box.height > 0 &&
      el.closest('[aria-hidden="true"],[inert]') === null &&
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
  }

  /** The text a subtree gives an accessible name, as name-from-content computes it. */
  const contentText = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return node.textContent ?? ''
    }
    if (!(node instanceof Element) || node.getAttribute('aria-hidden') === 'true') {
      return ''
    }
    const look = style(node)
    if (look.display === 'none' || look.visibility === 'hidden') {
      return ''
    }
    const label = node.getAttribute('aria-label')?.trim() ?? ''
    if (label !== '') {
      return label
    }
    if (node instanceof HTMLImageElement) {
      return node.alt
    }
    if (node.tagName.toLowerCase() === 'svg') {
      return node.querySelector('title')?.textContent ?? ''
    }
    return Array.from(node.childNodes).map(contentText).join(' ')
  }
  const INPUT_ROLES: Record<string, string> = {
    checkbox: 'checkbox',
    radio: 'radio',
    button: 'button',
    submit: 'button',
    reset: 'button',
    image: 'button',
  }
  const TAG_ROLES: Record<string, string> = { a: 'link', button: 'button', summary: 'button' }
  const implicitRole = (el: Element): string => {
    const tag = el.tagName.toLowerCase()
    if (el instanceof HTMLInputElement) {
      return INPUT_ROLES[el.type] ?? 'textbox'
    }
    return TAG_ROLES[tag] ?? 'textbox'
  }
  const inputName = (el: Element): string => {
    if (!(el instanceof HTMLInputElement)) {
      return ''
    }
    const defaults: Record<string, string> = { submit: 'Submit', reset: 'Reset' }
    if (['button', 'submit', 'reset'].includes(el.type)) {
      return el.value === '' ? (defaults[el.type] ?? '') : el.value
    }
    return el.type === 'image' ? el.alt : el.placeholder
  }
  const labelledBy = (el: Element): string =>
    (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .map((id) => document.getElementById(id))
      .map((ref) => (ref === null ? '' : (ref.getAttribute('aria-label') ?? contentText(ref))))
      .join(' ')
  const labelText = (el: Element): string => {
    const labels = 'labels' in el && el.labels instanceof NodeList ? Array.from(el.labels as NodeListOf<Element>) : []
    return labels.map(contentText).join(' ')
  }
  const accessibleName = (el: Element): string => {
    const role = el.getAttribute('role') ?? implicitRole(el)
    const fromContent = FROM_CONTENT.has(role) ? Array.from(el.childNodes).map(contentText).join(' ') : ''
    const placeholder = el.getAttribute('placeholder') ?? el.getAttribute('aria-placeholder') ?? ''
    const candidates = [labelledBy(el), el.getAttribute('aria-label') ?? '', labelText(el), inputName(el), fromContent]
    return [...candidates, el.getAttribute('title') ?? '', placeholder].map((s) => s.trim()).find((s) => s !== '') ?? ''
  }

  const positioned = (el: Element) => style(el).position !== 'static'
  const containingBlock = (el: Element): Element => {
    for (let at = el.parentElement; at !== null; at = at.parentElement) {
      if (positioned(at) || style(at).transform !== 'none') {
        return at
      }
    }
    return document.documentElement
  }
  /** The box an absolutely placed ::before or ::after takes taps on, which may reach past el. */
  const pseudoBox = (el: Element, which: '::before' | '::after'): DOMRect | null => {
    const look = getComputedStyle(el, which)
    const placed = look.position === 'absolute' || look.position === 'fixed'
    if (look.content === 'none' || look.display === 'none' || look.pointerEvents === 'none' || !placed) {
      return null
    }
    const block = positioned(el) ? el : containingBlock(el)
    const frame = block.getBoundingClientRect()
    const shift = look.transform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(look.transform)
    const left = frame.left + block.clientLeft + px(look.left) + shift.e
    const top = frame.top + block.clientTop + px(look.top) + shift.f
    return new DOMRect(left, top, px(look.width), px(look.height))
  }
  const hitArea = (el: Element): { width: number; height: number } => {
    const wrap = el.closest('label')
    const labels = 'labels' in el && el.labels instanceof NodeList ? Array.from(el.labels as NodeListOf<Element>) : []
    const boxes = [
      el.getBoundingClientRect(),
      pseudoBox(el, '::before'),
      pseudoBox(el, '::after'),
      ...[wrap, ...labels].filter((l) => l !== null && shown(l)).map((l) => l?.getBoundingClientRect() ?? null),
    ].filter((box): box is DOMRect => box !== null && box.width > 0 && box.height > 0)
    const left = Math.min(...boxes.map((b) => b.left))
    const top = Math.min(...boxes.map((b) => b.top))
    const right = Math.max(...boxes.map((b) => b.right))
    const bottom = Math.max(...boxes.map((b) => b.bottom))
    return { width: right - left, height: bottom - top }
  }
  const inlineLevel = (el: Element) => style(el).display.startsWith('inline')
  /** Whether `block` sets other text on the same lines as `el`, outside it. */
  const sharesLines = (block: Element, el: Element) => {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      let parent: Element | null = node.parentElement
      while (parent !== null && parent !== block && inlineLevel(parent)) {
        parent = parent.parentElement
      }
      if (parent === block && !el.contains(node) && (node.textContent ?? '').trim() !== '') {
        return true
      }
    }
    return false
  }
  /** A link or citation set in running text takes the line's height, which WCAG exempts. */
  const inText = (el: Element) => {
    if (el.textContent.trim() === '' || !inlineLevel(el)) {
      return false
    }
    let block = el.parentElement
    while (block !== null && inlineLevel(block)) {
      block = block.parentElement
    }
    return (
      block !== null &&
      ['block', 'flow-root', 'list-item', 'table-cell'].includes(style(block).display) &&
      sharesLines(block, el)
    )
  }
  const disabled = (el: Element) => el.matches(':disabled') || el.closest('[aria-disabled="true"]') !== null

  const problems: string[] = []
  const found = Array.from(document.querySelectorAll(controls)).filter(shown)
  for (const el of found) {
    if (!exempted(el, exempt.name) && accessibleName(el) === '') {
      problems.push(`no accessible name: ${describe(el)}`)
    }
    if (!targets || disabled(el) || inText(el) || exempted(el, exempt.target)) {
      continue
    }
    const { width, height } = hitArea(el)
    if (Math.round(width) < minTarget || Math.round(height) < minTarget) {
      problems.push(`target ${String(Math.round(width))}x${String(Math.round(height))}: ${describe(el)}`)
    }
  }
  return problems
}
