import { z } from 'zod'
import { localName, title } from './mod-names.js'
import { senderPath } from './webhook-senders.js'

const description = z.string().trim().max(300)

const headerName = z
  .string()
  .max(60)
  .regex(/^[A-Za-z][A-Za-z0-9-]*$/, 'A header name is letters, digits and -, such as X-Hub-Signature-256')

/**
 * hmac: the header holds the hex HMAC-SHA256 of the body after `prefix`, such as sha256=.
 * token: a sender that cannot sign sends the secret itself in the header, after `prefix`.
 */
const signature = z.strictObject({
  scheme: z.enum(['hmac', 'token']).default('hmac'),
  header: headerName,
  prefix: z
    .string()
    .max(20)
    .regex(/^[\w=:-]*$/)
    .default(''),
})

/**
 * A sender a webhook can take. Seti checks its signature or token before any of the mod's code
 * reads the body, so a mod can neither skip the check nor see the channel's secret.
 */
export const modWebhookSource = z
  .strictObject({
    id: localName,
    kind: z.literal('webhook'),
    title,
    description,
    signature,
    /** The header with the sender's own id for each delivery; Seti hashes the body without one. */
    delivery: headerName.optional(),
    /** A field of the JSON body with that id, for a sender that sends no such header. */
    deliveryField: senderPath.optional(),
    /** generated: Seti makes the secret; sender: the sender issues it and the user pastes it in. */
    secret: z.enum(['generated', 'sender']),
    /** What the sender calls the secret the user pastes in, such as Bridge token. */
    secretLabel: z.string().trim().max(40).optional(),
    /** Also take a form body whose payload field holds the JSON, as GitHub can send. */
    formPayload: z.boolean().default(false),
    kinds: z.array(z.string().max(80)).max(40).default([]),
    /** How to point the sender at the webhook. */
    setup: description,
    /** The setup as short steps, shown in order on the channel card. */
    steps: z.array(description).max(8).default([]),
  })
  .refine((source) => source.delivery === undefined || source.deliveryField === undefined, {
    message: 'Name the delivery id as a header or as a body field, not both',
    path: ['deliveryField'],
  })

/** A script a new poller can start from; the mod's server half gives the script. */
const pollerSource = z.strictObject({ id: localName, kind: z.literal('poller'), title, description })

export const modChannelSource = z.discriminatedUnion('kind', [modWebhookSource, pollerSource])
export type ModChannelSource = z.output<typeof modChannelSource>
export type ModWebhookSource = z.output<typeof modWebhookSource>
