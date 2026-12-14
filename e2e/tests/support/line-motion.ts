import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { openSeedDb } from './db.js'
import { paths } from './env.js'

/** One line the page marked as changing, as it stood the moment it was marked. */
export interface LineMark {
  mode: string
  text: string
  inRow: boolean
  animations: number
}

/** Seeds a running agent with no session, so its status line changes only when a test sets it. */
export async function runningAgent(title: string, line: string): Promise<string> {
  const db = openSeedDb()
  const id = randomUUID()
  await db.idleTask(id, title, paths.checkout, { at: new Date().toISOString(), status: 'running' })
  await db.run(`UPDATE task SET status_line = ? WHERE id = ?`, line, id)
  await db.close()
  return id
}

/** Sets the agent's status line, or its title, as the next poll of the list will read it. */
export async function updateAgent(id: string, column: 'status_line' | 'title', value: string): Promise<void> {
  const db = openSeedDb()
  await db.run(`UPDATE task SET ${column} = ? WHERE id = ?`, value, id)
  await db.close()
}

/** Records every line the page marks as changing, from the first paint on, in `__lineMarks`. */
export async function watchLineMarks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const marks: LineMark[] = []
    Reflect.set(window, '__lineMarks', marks)
    const note = (element: Element) => {
      const mode = element.getAttribute('data-changing')
      if (mode !== null) {
        marks.push({
          mode,
          text: element.textContent,
          inRow: element.closest('[data-task-id]') !== null,
          animations: element.getAnimations().length,
        })
      }
    }
    const onAdded = (node: Node) => {
      if (node instanceof Element) {
        note(node)
        node.querySelectorAll('[data-changing]').forEach(note)
      }
    }
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes' && record.target instanceof Element) {
          note(record.target)
        }
        record.addedNodes.forEach(onAdded)
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-changing'] })
  })
}

/** The marks recorded since the last call, which clears them. */
export async function takeLineMarks(page: Page): Promise<LineMark[]> {
  return page.evaluate(() => {
    const marks = Reflect.get(window, '__lineMarks') as LineMark[]
    return marks.splice(0)
  })
}

/** Animations running on agent lines now, the old line fading out included. */
export async function lineAnimations(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation instanceof CSSAnimation && ['line-write-in', 'line-fade-out'].includes(animation.animationName),
        ).length,
  )
}
