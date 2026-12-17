import { DESK_CARD_LIMITS, deskCardInput } from '@seti/shared'
import { showCard } from '../desk-cards.js'
import { desks } from '../store/desks.js'
import type { SetiTool } from './tool.js'

const L = DESK_CARD_LIMITS

/** Shows a card on the agent's own desk; offered only while the desk is on. */
export const SHOW_CARD: SetiTool = {
  name: 'show_card',
  alwaysLoad: true,
  description:
    'Show a card on your desk, the only thing people who use your desk see from you; your other words stay ' +
    `in your chat. A card has a title (${String(L.title)} characters) and 1 to ${String(L.blocks)} blocks: ` +
    `text (plain words with bold, italics and lists, never a link or an image, ${String(L.text)} characters), facts (up to ${String(L.rows)} ` +
    `label and value rows), steps (up to ${String(L.steps)} items, each done, now or todo), link (an https ` +
    `address and a label, ${String(L.links)} a card at most) and status (one short line while you work). ` +
    'ask offers people 2 to 6 choices, or asks for fields of your desk by id with a submit label. replaces ' +
    'puts the card in place of an earlier one of yours by its card_id. Seti checks the whole card first: a ' +
    `card that does not fit is refused with the reason and nothing shows. A turn makes at most ${String(L.callsPerTurn)} show_card calls.`,
  input: deskCardInput.shape,
  call: async (args, ctx) => showCard(ctx.caller, args, ctx.callId ?? null),
}

/** The tools an agent has while its desk is on. */
export const deskToolsOf = async (taskId: string): Promise<readonly SetiTool[]> =>
  (await desks.isOn(taskId)) ? [SHOW_CARD] : []
