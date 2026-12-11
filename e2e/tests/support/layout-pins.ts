import type { TestInfo } from '@playwright/test'
import { CALM_GAPS } from './calm-gaps.js'
import { UNCONVERTED_A_L } from './calm-unconverted-a-l.js'
import { UNCONVERTED_M_Z } from './calm-unconverted-m-z.js'
import { UNCONVERTED_PHONE } from './calm-unconverted-phone.js'
import type { Layout } from './frame.js'

/** Tests by spec file, then by title, each with why it runs classic. */
export type Pins = Readonly<Record<string, Readonly<Record<string, string>>>>

/** Tests that prove the classic layout is unchanged; they go when the classic layout goes. */
const CLASSIC_ONLY: Readonly<Record<string, readonly string[]>> = {
  'calm-agent-colour.spec.ts': [
    'with the Calm layout off an agent view sets no colour variable and keeps its classic box',
  ],
  'calm-agent-settings.phone.spec.ts': [
    'with the Calm layout off the phone settings sheet keeps its square corners and underlined tabs',
  ],
  'calm-agent-settings.spec.ts': [
    'with the Calm layout off the agent settings keep their labelled cog, underlined tabs and width',
  ],
  'calm-agents.phone.spec.ts': ['with the Calm layout off the phone list keeps its classic groups'],
  'calm-agents.spec.ts': ['with the Calm layout off the agent list keeps its classic groups'],
  'calm-chat.phone.spec.ts': ['with the Calm layout off the phone keeps its reply box without model or mode'],
  'calm-chat.spec.ts': ['with the Calm layout off the chat keeps its full width, its box and no Send on a keyboard'],
  'calm-chrome.phone.spec.ts': ['with the Calm layout off a phone keeps the centred square confirm'],
  'calm-chrome.spec.ts': [
    'with the Calm layout off the palette, dialogs, guide and crash view keep their square look',
    'signed out > with the Calm layout off the sign-in page keeps its card',
  ],
  'calm-context.phone.spec.ts': ['with the Calm layout off a phone keeps the classic knowledge card'],
  'calm-context.spec.ts': ['with the Calm layout off, Context, Knowledge and Dreams keep their classic look'],
  'calm-diff.phone.spec.ts': ['with the Calm layout off a phone agent has no panel tabs'],
  'calm-diff.spec.ts': ['with the Calm layout off the agent header has no Diff and no panel'],
  'calm-ea.phone.spec.ts': ['with the Calm layout off the phone EA page keeps its classic reply box'],
  'calm-ea.spec.ts': ['with the Calm layout off the EA page keeps Call under the message box and a square call card'],
  'calm-frame.phone.spec.ts': ['with the Calm layout off the phone keeps its menu and has no tab bar'],
  'calm-frame.spec.ts': ['with the Calm layout off the classic frame stays as it was'],
  'calm-grid.spec.ts': ['with the Calm layout off grid panels stay square with outlined toolbar buttons'],
  'calm-header.phone.spec.ts': [
    'with the Calm layout off the phone header keeps its arrow, its red badge and its PR button',
  ],
  'calm-header.spec.ts': ['with the Calm layout off the agent header keeps its rows, its tint and its buttons'],
  'calm-home.phone.spec.ts': ['with the Calm layout off the phone Home strip keeps its alert'],
  'calm-home.spec.ts': ['with the Calm layout off Home keeps its alert, stripes and outlined toggles'],
  'calm-layout.phone.spec.ts': ['the phone turns the Calm layout on and off from Settings, General'],
  'calm-layout.spec.ts': [
    'the Calm layout is off until turned on, brings its palette and type, and stays on',
    'the current section reads in the selection colour in Calm and in the primary one in classic',
  ],
  'calm-lines.phone.spec.ts': ['with the Calm layout off the phone keeps the ruled tool group'],
  'calm-lines.spec.ts': ['with the Calm layout off tool calls keep their rule and edits their input'],
  'calm-pad.phone.spec.ts': ['with the Calm layout off the phone pad stays in the menu drawer'],
  'calm-pad.spec.ts': ['with the Calm layout off the pad window stays square under its 32 px header'],
  'calm-panel.phone.spec.ts': ['with the Calm layout off, Processes on a phone keeps its sheet'],
  'calm-panel.spec.ts': ['with the Calm layout off, Files keeps its side pane and Processes its sheet'],
  'calm-queued.spec.ts': ['with the Calm layout off waiting updates keep the classic band'],
  'calm-requests-page.phone.spec.ts': ['with the Calm layout off a phone keeps the framed agent groups on Requests'],
  'calm-requests-page.spec.ts': ['with the Calm layout off the Requests page keeps one framed group per agent'],
  'calm-requests.phone.spec.ts': ['with the Calm layout off the phone permission card keeps its hand'],
  'calm-requests.spec.ts': ['with the Calm layout off the permission card keeps its hand and its warning frame'],
  'calm-settings-security.phone.spec.ts': ['with the Calm layout off a credential keeps its classic phone header'],
  'calm-settings-security.spec.ts': [
    'with the Calm layout off, a credential keeps its classic header and the chain its colour',
  ],
  'calm-settings.phone.spec.ts': ['with the Calm layout off the phone keeps its settings list and no More groups'],
  'calm-settings.spec.ts': ['with the Calm layout off, settings keep their own list and square cards'],
  'calm-sidebar-status.spec.ts': ['with Calm off the classic band and status bar stay as they were'],
  'calm-start.phone.spec.ts': ['with the Calm layout off a phone keeps the classic start page'],
  'calm-start.spec.ts': ['with the Calm layout off the start page and an archived agent keep their classic look'],
  'calm-subagents.spec.ts': ['with the Calm layout off a subagent keeps the classic header and strip'],
  'calm-terminals.phone.spec.ts': ['with the Calm layout off the phone menu still opens a terminal alone'],
  'calm-terminals.spec.ts': ['with the Calm layout off the terminal shows alone under its classic bar'],
  'calm-tool-spacing.spec.ts': ['with the Calm layout off tool lines keep the classic room around them'],
  'continue-on.phone.spec.ts': [
    'in the classic layout continuing on another runtime fits a phone, from the cog to the transcript note',
  ],
  'continue-on.spec.ts': [
    'in the classic layout a Codex agent continues on Claude Code from its settings, keeping its conversation',
    'in the classic layout a Claude Code agent shows no picker while no other runtime is on',
  ],
  'turn-edits.spec.ts': ['with the Calm layout off the line lists the edited files without a Diff button'],
}

const PINNED: readonly Pins[] = [CALM_GAPS, UNCONVERTED_A_L, UNCONVERTED_M_Z, UNCONVERTED_PHONE]

/** The layout a test runs in unless it chooses one: Calm, or classic for the tests listed. */
export function defaultLayout(testInfo: TestInfo): Layout {
  const [file = '', ...titles] = testInfo.titlePath
  const title = titles.join(' > ')
  const classic =
    CLASSIC_ONLY[file]?.includes(title) === true || PINNED.some((pins) => pins[file]?.[title] !== undefined)
  return classic ? 'classic' : 'calm'
}
