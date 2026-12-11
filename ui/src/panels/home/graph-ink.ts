import { hexOf, type AgentColor } from '@seti/shared'
import { isCalmLayout } from '@/components/theme/layout'
import { agentStripe } from '@/lib/agent-color-sheet'
import { readTokens } from '@/lib/theme-tokens'

const TOKENS = [
  '--background',
  '--foreground',
  '--muted-foreground',
  '--border',
  '--card',
  '--primary',
  '--running',
  '--attention',
  '--warning',
  '--destructive',
  '--success',
] as const

/** The theme's colours as `#rrggbb`, which a canvas draws with. */
export interface GraphInk {
  background: string
  foreground: string
  muted: string
  border: string
  card: string
  running: string
  /** The ring of an agent that needs the user: attention in Calm, the warning colour in classic. */
  needsYou: string
  destructive: string
  /** The ring of a finished agent: muted in Calm, where colour marks only what needs the user. */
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
  const calm = isCalmLayout()
  const stripes = new Map<AgentColor, string>()
  return {
    background: hexOf(tokens['--background']),
    foreground: hexOf(tokens['--foreground']),
    muted,
    border: hexOf(tokens['--border']),
    card: hexOf(tokens['--card']),
    running: hexOf(tokens[calm ? '--running' : '--primary']),
    needsYou: hexOf(tokens[calm ? '--attention' : '--warning']),
    destructive: hexOf(tokens['--destructive']),
    done: calm ? muted : hexOf(tokens['--success']),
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
