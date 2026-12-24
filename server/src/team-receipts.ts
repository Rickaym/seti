import type { TeamMessage, TeamWindow } from '@seti/shared'
import { fromUserAtSeti } from './ea-guard.js'
import { receiptLapse } from './receipt-read.js'
import { taskInputs } from './store/inputs.js'
import { teamMessages } from './store/team.js'

/**
 * Group chat messages as the reader may see them: the user's reads carry Seti's receipt of the
 * user's words on each direct message between agents, and whether it still counts; every other
 * reader, the EA, agents, mods and devices included, gets the messages as they are.
 */
export async function withReceipts(messages: TeamMessage[], at = Date.now()): Promise<TeamMessage[]> {
  if (!fromUserAtSeti()) {
    return messages
  }
  const sent = messages.flatMap((message) =>
    message.to_kind === 'task' && message.to_task_id !== null
      ? [{ id: message.id, to_task_id: message.to_task_id }]
      : [],
  )
  const found = await taskInputs.receipts(sent)
  if (found.size === 0) {
    return messages
  }
  return Promise.all(
    messages.map(async (message) => {
      const receipt = found.get(message.id)
      if (receipt === undefined) {
        return message
      }
      return { ...message, receipt: { ...receipt, lapsed: await receiptLapse(receipt, message.created_at, at) } }
    }),
  )
}

/** A window around a message, with receipts for the user as withReceipts gives them. */
export const windowWithReceipts = async (window: TeamWindow): Promise<TeamWindow> => ({
  ...window,
  messages: await withReceipts(window.messages),
})

/** One direct message with its receipt, for the user's stream once Seti stored the receipt. */
export async function receiptMessage(messageId: number): Promise<TeamMessage | null> {
  const message = await teamMessages.get(messageId)
  if (message === undefined) {
    return null
  }
  const [shown] = await withReceipts([message])
  return shown?.receipt === undefined ? null : shown
}
