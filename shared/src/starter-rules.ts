import { z } from 'zod'
import type { RecognisedAs } from './mcp-recognised.js'
import { permissionRuleText } from './permissions.js'

/** The behaviors a starter set uses, in the order the set shows them. */
export const STARTER_BEHAVIORS = ['allow', 'review', 'ask'] as const
export type StarterBehavior = (typeof STARTER_BEHAVIORS)[number]

/**
 * Rules Seti offers for a messaging server no rule names yet, from the server's own tools:
 * allow its reads, review its sends, ask before its deletes. Nothing applies until the user does.
 */
export interface StarterRuleSet {
  /** The rule that names every tool of the server, such as mcp__chat. */
  server: string
  /** The server's name as Settings shows it. */
  label: string
  /** What Seti recognises the server as; null when only its tools say it sends. */
  recognised_as: RecognisedAs
  allow: string[]
  review: string[]
  ask: string[]
  /** How many of its tools the set leaves to the rules there are now. */
  left: number
}

/** What each part of a starter set does, in the words the set shows before it applies. */
export const STARTER_WORDS: Readonly<Record<StarterBehavior, { title: string; does: string }>> = {
  allow: { title: 'Allow reads', does: 'Agents run these without asking: they only read.' },
  review: {
    title: 'Review sends',
    does: 'Each send waits for you to read it, edit it and send it, in Bypass too.',
  },
  ask: {
    title: 'Ask first',
    does: 'These delete or remove, so Seti asks before each runs, even when another rule allows the server.',
  },
}

/** The line under a set for the tools it leaves alone. */
export const starterLeftWords = (left: number): string =>
  left === 1
    ? 'Its other tool keeps asking as it does now.'
    : `Its other ${String(left)} tools keep asking as they do now.`

const STARTER_SERVER = /^mcp__[\w-]+$/
const RULES_MAX = 300

const starterServer = z.string().trim().max(200).regex(STARTER_SERVER, 'Name a server, such as mcp__chat')
const starterRules = z.array(permissionRuleText).max(RULES_MAX)

/** The set the user read and applies; Seti applies it only while it offers exactly that set. */
export const applyStarterRulesInput = z.object({
  server: starterServer,
  allow: starterRules,
  review: starterRules,
  ask: starterRules,
})
export type ApplyStarterRulesInput = z.infer<typeof applyStarterRulesInput>

/** The server whose starter set the user declines, so Seti offers it no more. */
export const declineStarterRulesInput = z.object({ server: starterServer })
export type DeclineStarterRulesInput = z.infer<typeof declineStarterRulesInput>
