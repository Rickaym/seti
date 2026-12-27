import type { TeamPosted } from '@seti/shared'
import { inLane, laneSettled } from './task-lane.js'
import { postTeamMessage } from './team.js'

/** Waits until every task the post reaches was handed it, whatever its lane was busy with. */
export async function handedOver(posted: TeamPosted): Promise<TeamPosted> {
  await Promise.all(posted.deliveries.map(async (delivery) => laneSettled(delivery.task_id)))
  return posted
}

/** Posts as postTeamMessage does, then waits until each task it reaches was handed the message. */
export const postAndSettle = async (...args: Parameters<typeof postTeamMessage>): Promise<TeamPosted> =>
  handedOver(await postTeamMessage(...args))

/** Something that stays shut until the test opens it. */
export function gate(): { opened: Promise<void>; open: () => void } {
  let open: () => void = () => undefined
  const opened = new Promise<void>((resolve) => {
    open = resolve
  })
  return { opened, open }
}

/** Takes the task's lane until the returned function frees it. */
export function takeLane(taskId: string): () => Promise<void> {
  const { opened, open } = gate()
  const work = inLane(taskId, async () => opened)
  return async () => {
    open()
    await work
  }
}
