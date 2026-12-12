import type { Pins } from './layout-pins.js'

/** Desktop tests, m to z, still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_M_Z: Pins = {
  'stream-resume.spec.ts': {
    'a network drop mid-turn ends with the rows and status the server holds':
      'Calm shows Interrupt only once text is typed, Stop otherwise; use Stop as the running marker',
    'coming back to an agent resumes its stream after the cached rows':
      'Calm row name starts with its status glyph label and sits in the sidebar; select by data-task-id',
  },
  'subagents-perf.spec.ts': {
    'a long subagents list opens and takes one more subagent without freezing':
      'Calm header has no subagents-button; Subagents is a row of the header More menu (pickMore)',
    'keyboard and screen readers reach every row of a long subagents list':
      'Calm header has no subagents-button; Subagents is a row of the header More menu (pickMore)',
  },
  'subtask-status.spec.ts': {
    'a task shows running while a background subagent runs after its turn, until the subagent ends':
      'Calm header shows a status glyph, not running text; list row is in the sidebar and named by glyph',
  },
  'subtasks.spec.ts': {
    'subtasks > keeps every agent row one line with no subagent mark in the list':
      'Calm row has a row button and an Archive button; measure the data-row-nav button instead',
    'subtasks > opens a subtask as its own read-only view':
      'Calm writes a call as a sentence; the command is in the sentence text, not in tool-summary',
    'subtasks > the header button lists the subagents, and a subagent view keeps the strip':
      'Calm header has no subagents-button; Subagents is a row of the header More menu (pickMore)',
  },
  'task-inputs.spec.ts': {
    'says when a burst of automatic turns paused a wake task and offers to hand over now':
      'CalmQueued carries no data-waiting; the reason is the popover text (Queued updates)',
    'shows PR updates in the transcript, marks the unread ones and switches the task mode':
      'CalmQueued carries no data-waiting; the reason is the popover text (Queued updates)',
  },
  'task-prs.spec.ts': {
    'brings PRs still in flight in front of merged ones':
      'Calm header shows one PR chip plus N more in group Pull requests, not one group per PR',
    'folds a long PR list into a list that opens over the header':
      'Calm header shows one PR chip plus N more in group Pull requests, not one group per PR',
    'links two pull requests from different repos to one task and unlinks one':
      'Calm has no Link PR button in the header; it is in the PR list and the header More menu',
    'shows complete for an idle task once its linked PRs are merged or closed':
      'Calm header shows a status glyph, not complete text; list rows are in the sidebar',
    'the PR chip row holds one count at every width, with no flicker at the boundaries':
      'Calm header shows one PR chip plus N more in group Pull requests, not one group per PR',
  },
  'team-chat.spec.ts': {
    'opens the group chat beside any page, suggests handles, mutes an agent and shows messages live':
      'Calm Group chat is the Tools button Group chat (aria-pressed), not the team-chat-toggle',
  },
  'terminal-grid.spec.ts': {
    'in the grid the terminal button adds a tile that keeps its shell across a reload, Tidy and leaving the grid':
      "Calm Terminals tool opens the Terminals page; the grid toolbar's terminal button adds a tile",
  },
  'terminal.spec.ts': {
    "agents' own menus and header no longer carry a terminal": 'the Calm agent panel has a Terminal tab by design',
    'the dock a viewer left becomes terminals the button opens':
      'Calm Terminals tool opens the list page; a docked terminal shows there to open, not by one tap',
    'the switcher opens, names and switches terminals, and a stopped shell restarts':
      'the Calm terminal bar names terminals differently in its switcher',
    'with an agent open alone, the button opens a terminal alone in its folder that a reload reattaches':
      "Calm opens an agent's terminal from its header Panel (Terminal tab), not the Terminals tool",
  },
  'text-pad.spec.ts': {
    'the Pad icon opens a window over the page that saves as you type':
      'Calm sidebar is not the classic icon rail; Pad is a Tools button and its box differs',
    'the window moves and resizes, and a reload brings it back where it was':
      'the Calm pad window clamps the resize differently near the window edge',
  },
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
  'transcript-loading.spec.ts': {
    'a quick transcript never flashes the skeleton, and a reconnect keeps the rows':
      'Calm row name starts with its status glyph label and sits in the sidebar; select by data-task-id',
    'a slow transcript shows the header at once, then a skeleton that rows replace in place':
      'Calm row name starts with its status glyph label and sits in the sidebar; select by data-task-id',
    'switching back to an agent shows its cached transcript at once':
      'Calm row name starts with its status glyph label and sits in the sidebar; select by data-task-id',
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
