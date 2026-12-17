import type { DeskDefinition, Task } from '@seti/shared'
import { getDesk, removeDesk, saveDesk, setDeskEnabled } from '../desks.js'
import { taskContextPacks } from '../store/context.js'
import { done } from './tool.js'

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** The agent's role and desk in words, the desk's definition whole so a caller can edit it. */
export async function roleAndDesk(task: Task) {
  const role = (await taskContextPacks.list(task.id)).find((pack) => pack.kind === 'role')
  const { desk, unreadable, enabled } = await getDesk(task.id)
  const roleLine = role === undefined ? `${task.title} has no role.` : `${task.title} has the role ${role.name}.`
  if (unreadable !== null) {
    return done(`${roleLine} ${unreadable.reason}.`)
  }
  if (desk === null) {
    return done(`${roleLine} It has no desk.`)
  }
  const { actions, fields } = desk.definition
  return done(
    `${roleLine} Its desk, revision ${String(desk.revision)}, has ${plural(actions.length, 'action')} and ` +
      `${plural(fields.length, 'field')} and is ${enabled ? 'on' : 'off'}; people cannot use it yet. ` +
      `Definition: ${JSON.stringify(desk.definition)}`,
  )
}

/** Saves the agent's desk whole over the one it has now, or removes it. */
export async function changeDesk(task: Task, desk: DeskDefinition | undefined) {
  if (desk === undefined) {
    await removeDesk(task.id)
    return done(`Removed the desk of ${task.title}.`)
  }
  const current = await getDesk(task.id)
  const revision = current.desk?.revision ?? current.unreadable?.revision ?? null
  const saved = await saveDesk(task.id, { definition: desk, revision })
  const off = current.enabled ? ' The desk was on, so it is off until the user turns it on again.' : ''
  return done(`Saved revision ${String(saved.revision)} of the desk of ${task.title}; people cannot use it yet.${off}`)
}

/** Turns the agent's desk off; only the user turns one on. */
export async function switchDesk(task: Task, enabled: boolean) {
  await setDeskEnabled(task.id, enabled)
  return done(`Turned the desk of ${task.title} ${enabled ? 'on' : 'off'}.`)
}
