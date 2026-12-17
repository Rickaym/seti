export type ReachRule = 'name' | 'target' | 'scroll' | 'corners'

interface ReachExemption {
  /** Elements, and everything inside them, the rules skip. */
  selector: string
  rules: readonly ReachRule[]
  /** One line on why the design is deliberate. */
  why: string
}

/** Deliberate designs the end-of-spec reach check skips; keep it short and every entry narrow. */
export const REACH_EXEMPT: readonly ReachExemption[] = [
  {
    selector: '[data-prose] a',
    rules: ['target'],
    why: 'Links in rendered Markdown are text links that take their line height, which WCAG exempts.',
  },
  {
    selector: '.excalidraw',
    rules: ['name', 'target'],
    why: 'The draw mod embeds Excalidraw, whose own toolbar and menus Seti does not build.',
  },
  {
    selector: '.cm-announced',
    rules: ['scroll'],
    why: "CodeMirror's screen reader announcer sits off screen on purpose.",
  },
  {
    selector: "[data-look='classic']",
    rules: ['corners'],
    why: 'The Classic look squares every corner on purpose, chips and badges included.',
  },
]
