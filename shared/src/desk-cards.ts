import { z } from 'zod'
import { deskId, deskLine, deskText } from './desk.js'

/** How much one card may hold, and how many an agent shows. */
export const DESK_CARD_LIMITS = {
  title: 80,
  blocks: 8,
  text: 1200,
  rows: 8,
  rowLabel: 40,
  rowValue: 160,
  steps: 12,
  step: 120,
  links: 4,
  linkLabel: 60,
  url: 500,
  status: 80,
  choices: 6,
  choice: 40,
  askFields: 4,
  submit: 24,
  /** The whole card as JSON. */
  bytes: 6000,
  /** show_card calls one turn may make, new cards and replacements alike. */
  callsPerTurn: 12,
  /** Cards Seti keeps per agent; older ones stay in the transcript only. */
  kept: 200,
} as const

const L = DESK_CARD_LIMITS

/** A link people may open: https, no credentials in it, stored as the URL parser writes it. */
const httpsUrl = z
  .string()
  .trim()
  .max(L.url)
  .refine((text) => {
    try {
      const url = new URL(text)
      return url.protocol === 'https:' && url.username === '' && url.password === ''
    } catch {
      return false
    }
  }, 'A link is an https address with no user name or password in it')
  .transform((text) => new URL(text).href)

/** Markdown that draws an image or a link in text, and bare web addresses a renderer links. */
const LINK_OR_IMAGE = /!\[|\]\(|\]\[|<[a-z][\w+.-]*:|:\/\/|\bwww\.|^ {0,3}\[[^\]\n]*\]:/im

/** Text for a card: plain words with simple inline formatting, never a link or an image. */
const cardText = deskText(L.text)
  .pipe(z.string().min(1))
  .refine((text) => !LINK_OR_IMAGE.test(text), 'Text holds no links or images; put a link in a link block')

const textBlock = z.strictObject({ kind: z.literal('text'), text: cardText })
const factsBlock = z.strictObject({
  kind: z.literal('facts'),
  rows: z
    .array(z.strictObject({ label: deskLine(L.rowLabel), value: deskLine(L.rowValue) }))
    .min(1)
    .max(L.rows),
})
const stepsBlock = z.strictObject({
  kind: z.literal('steps'),
  items: z
    .array(z.strictObject({ label: deskLine(L.step), state: z.enum(['done', 'now', 'todo']) }))
    .min(1)
    .max(L.steps),
})
const linkBlock = z.strictObject({ kind: z.literal('link'), label: deskLine(L.linkLabel), url: httpsUrl })
const statusBlock = z.strictObject({ kind: z.literal('status'), text: deskLine(L.status) })

export const deskBlock = z.discriminatedUnion('kind', [textBlock, factsBlock, stepsBlock, linkBlock, statusBlock])
export type DeskBlock = z.infer<typeof deskBlock>

const unique = (values: readonly string[]) => new Set(values).size === values.length

/** What a card asks people: one of a few choices, or fields from the desk's own list. */
export const deskAsk = z.union([
  z.strictObject({
    choices: z.array(deskLine(L.choice)).min(2).max(L.choices).refine(unique, 'Each choice must differ'),
  }),
  z.strictObject({
    fields: z.array(deskId).min(1).max(L.askFields).refine(unique, 'A card names a field once'),
    submit: deskLine(L.submit),
  }),
])
export type DeskAsk = z.infer<typeof deskAsk>

/** The host a client shows beside a stored link's label. */
export const linkHost = (url: string): string => new URL(url).hostname

/** One card an agent shows on its desk with `show_card`. */
export const deskCardInput = z
  .strictObject({
    title: deskLine(L.title),
    blocks: z.array(deskBlock).min(1).max(L.blocks),
    ask: deskAsk.optional(),
    /** An earlier card of this agent's desk that this one takes the place of. */
    replaces: z.number().int().min(1).optional(),
  })
  .superRefine((card, ctx) => {
    if (card.blocks.filter((block) => block.kind === 'link').length > L.links) {
      ctx.addIssue({ code: 'custom', path: ['blocks'], message: `A card holds at most ${String(L.links)} links` })
    }
    if (JSON.stringify(card).length > L.bytes) {
      ctx.addIssue({ code: 'custom', message: `A card holds at most ${String(L.bytes)} characters in all` })
    }
  })
export type DeskCardInput = z.infer<typeof deskCardInput>
