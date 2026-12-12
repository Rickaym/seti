import type { Pins } from './layout-pins.js'

/** Desktop tests, m to z, still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_M_Z: Pins = {
  'themes.spec.ts': {
    "a theme mod turned off shows the default at once, and the user's theme returns with it":
      'Calm desktop New agent sits in the sidebar, not in main; read the colour from the sidebar button',
    'catppuccin uses latte for light and the chosen flavour for dark':
      'Calm desktop New agent sits in the sidebar, not in main; read the colour from the sidebar button',
    'claude paints cream and a deep orange when light, charcoal and the Claude orange when dark':
      'Calm desktop New agent sits in the sidebar, not in main; read the colour from the sidebar button',
    'switching back to default restores the exact default colours':
      'Calm desktop New agent sits in the sidebar, not in main; read the colour from the sidebar button',
    'the accent drives primary colours and every choice survives a reload':
      'Calm desktop New agent sits in the sidebar, not in main; read the colour from the sidebar button',
  },
  'titlebar.spec.ts': {
    'the header follows the strip as it changes and returns when the OS title bar does':
      'Calm sky bar starts with the Sidebar button over the rail, so the SETI logo sits past 16 px',
    'the menu and its drawer take clicks over the title bar in a narrow window':
      'a 700px Calm window uses the phone frame with bottom tabs, not a header Menu over the title bar',
  },
  'tool-groups.spec.ts': {
    'a long group label truncates in a narrow transcript instead of scrolling it sideways':
      'Calm group row gives the label room (detail truncates first), so the label does not overflow',
    'folds a burst of commands into one row that opens to compact calls and a full command':
      'Calm draws only the first kind icon (calm:hidden on the rest), so Read: 2 has no hover target',
  },
  'vim-mode.spec.ts': {
    'Vim mode moves the active grid panel with h and l and leaves terminals every key':
      'expects the Agents list as an active grid panel; Calm keeps the list in the sidebar',
  },
  'weather.spec.ts': {
    'turning the Weather mod off takes the band and its route away, and on brings them back':
      'Calm sky always draws the day without the Weather mod; only the weather layer goes',
  },
  'workers-list.spec.ts': {
    "a worker shows in its parent's subagents list like a subagent and opens its own chat":
      'Calm desktop agent rows sit in the sidebar, not main; use agentList(page)',
    'the agent filter still finds a worker its parent lists':
      'Calm desktop agent rows sit in the sidebar, not main; use agentList(page)',
  },
  'workspace-notifications.spec.ts': {
    'a device hears only about its open workspace until the setting is off':
      'Calm switcher count element holds its description text too; read the visible number only',
  },
  'workspaces.spec.ts': {
    'a new workspace starts empty, lists only its agents and keeps its own pinned ones':
      'Calm desktop agent list (and its empty text) sits in the sidebar, not main; use agentList',
    'deleting a workspace > is refused while it holds agents, archived ones too, and goes once it is empty':
      'Calm desktop agent rows sit in the sidebar, not main; use agentList(page)',
    'the switcher fits the narrowest list and cuts a long name short':
      'Calm sidebar is a fixed width with no list resize handle; test the switcher at the sidebar width',
  },
}
