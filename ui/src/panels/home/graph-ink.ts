import { hexOf, type AgentColor } from '@seti/shared'
import { agentStripe } from '@/lib/agent-color-sheet'
import { readTokens } from '@/lib/theme-tokens'

const TOKENS = [
  '--background',
  '--foreground',
  '--muted-foreground',
  '--border',
  '--card',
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
  /** The ring of an agent that needs the user, in the attention colour. */
  needsYou: string
  destructive: string
  /** The interface's family for labels, so a look's type reaches the canvas too. */
  family: string
  /** An agent's stripe, or the muted colour for an agent without one. */
  agent: (color: AgentColor | null) => string
}

/** The family the interface sets its labels in, as the look on <html> chooses it. */
function fontFamily(): string {
  const family = getComputedStyle(document.documentElement).getPropertyValue('--font-sans').trim()
  return family === '' ? 'sans-serif' : family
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
    needsYou: hexOf(tokens['--attention']),
    destructive: hexOf(tokens['--destructive']),
    family: fontFamily(),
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
