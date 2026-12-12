import { hexOf, type AgentColor } from '@seti/shared'
import { agentStripe } from '@/lib/agent-color-sheet'
import { readTokens } from '@/lib/theme-tokens'

const TOKENS = [
  '--background',
  '--foreground',
  '--muted-foreground',
  '--border',
  '--card',
  '--running',
  '--attention',
  '--destructive',
] as const

/** The theme's colours as `#rrggbb`, which a canvas draws with. */
export interface GraphInk {
  background: string
  foreground: string
  muted: string
  border: string
  card: string
  running: string
  /** The ring of an agent that needs the user, in the attention colour. */
  needsYou: string
  destructive: string
  /** The ring of a finished agent: muted, since colour marks only what needs the user. */
  done: string
  /** An agent's stripe, or the muted colour for an agent without one. */
  agent: (color: AgentColor | null) => string
}

/** Reads the theme now on <html>; call it again after the theme changes. */
export function readGraphInk(): GraphInk | null {
  const tokens = readTokens(TOKENS)
  if (tokens === null) {
    return null
  }
  const muted = hexOf(tokens['--muted-foreground'])
  const stripes = new Map<AgentColor, string>()
  return {
    background: hexOf(tokens['--background']),
    foreground: hexOf(tokens['--foreground']),
    muted,
    border: hexOf(tokens['--border']),
    card: hexOf(tokens['--card']),
    running: hexOf(tokens['--running']),
    needsYou: hexOf(tokens['--attention']),
    destructive: hexOf(tokens['--destructive']),
    done: muted,
    agent: (color) => {
      if (color === null) {
        return muted
      }
      const known = stripes.get(color)
      if (known !== undefined) {
        return known
      }
      const stripe = agentStripe(color) ?? muted
      stripes.set(color, stripe)
      return stripe
    },
  }
}
