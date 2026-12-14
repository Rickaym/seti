import type { Page } from '@playwright/test'

/** Holds the code editor's chunk until the returned function lets it load. */
export async function holdEditorChunk(page: Page): Promise<() => void> {
  let release: () => void = () => undefined
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/CodeMirrorEditor-[^/]*\.js$/, async (route) => {
    await held
    await route.continue()
  })
  return release
}

/**
 * Types `text` into the code editor in the same task that mounts it, before React's effects for
 * that mount run, as a keystroke queued while the page was busy lands. Android's editor takes
 * text through an EditContext, so there the text arrives as the keyboard's text update.
 */
export async function typeAsEditorMounts(page: Page, text: string): Promise<void> {
  await page.evaluate((typed) => {
    interface Context extends EventTarget {
      selectionStart: number
      updateText: (start: number, end: number, text: string) => void
      updateSelection: (start: number, end: number) => void
    }
    type TextUpdate = new (type: string, init: Record<string, number | string>) => Event
    const typeInPage = () => {
      const selection = getSelection()
      if (selection === null || selection.rangeCount === 0) {
        throw new Error('The code editor has no caret to type at')
      }
      const node = document.createTextNode(typed)
      selection.getRangeAt(0).insertNode(node)
      selection.collapse(node, typed.length)
    }
    const typeInContext = (context: Context) => {
      const at = context.selectionStart
      const end = at + typed.length
      context.updateText(at, at, typed)
      context.updateSelection(end, end)
      const Update = (window as unknown as { TextUpdateEvent: TextUpdate }).TextUpdateEvent
      const init = { updateRangeStart: at, updateRangeEnd: at, text: typed, selectionStart: end, selectionEnd: end }
      context.dispatchEvent(new Update('textupdate', init))
    }
    const observer = new MutationObserver(() => {
      const content = document.querySelector<HTMLElement & { editContext?: Context | null }>('.cm-content')
      if (content === null) {
        return
      }
      observer.disconnect()
      const context = content.editContext ?? null
      if (context === null) {
        typeInPage()
      } else {
        typeInContext(context)
      }
    })
    observer.observe(document.body, { childList: true, subtree: true })
  }, text)
}
