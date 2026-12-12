import type { Pins } from './layout-pins.js'

const IDLE_DETAILS =
  'Calm has no EA details between calls: the EA row shows setup or a failed call, its page calls and opens settings'

/** Desktop tests, a to l, still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_A_L: Pins = {
  'delegates.spec.ts': {
    "an agent started by another opens from its caller's subagents list with its brief":
      'Calm lists subagents and delegates in the header row/More, not main rows',
  },
  'demo.spec.ts': {
    'a visitor enters, answers a scripted permission prompt and gets a PR':
      'openAgent clicks the agent row in main; Calm desktop lists agents in the sidebar',
  },
  'drafts.spec.ts': {
    'keeps an unsent reply per task across views and reloads, and drops it once sent':
      "row name match also hits the Calm row's Archive <title> button; use exact or the row's first button",
    'keeps the start page draft through leaving it and clears it once the agent starts':
      'New agent sits in the Calm sidebar, not in main (#agents shows the start page)',
  },
  'draw-reach.spec.ts': {
    "the mod's row and page offer New drawing with its keys, as the shortcut guide does":
      'Calm shortcut guide draws each key as its own kbd (Ctrl Shift D), not the text Ctrl+Shift+D',
  },
  'ea-chat.spec.ts': {
    'spoken turns are marked, a question to act offers yes, and a draft survives leaving':
      'no Agents section button on Calm desktop; agents are in the sidebar (goto #agents or a row)',
  },
  'ea.spec.ts': {
    'hovering the bar shows the call state, its level and the call buttons only':
      "Calm EA call card is not found inside the bar's EA group; it opens from the sky/section item",
    'the EA leads the sidebar as its chat and the status bar as its call':
      'Calm Sections nav is Home, Requests, EA (3 rows, EA last); test expects classic Work group of 4 with EA first',
    'the gear in the popover opens Settings, EA and closes the popover': IDLE_DETAILS,
    'the popover never takes focus or keys from the task composer': IDLE_DETAILS,
    'the details stay open while the pointer is inside them': IDLE_DETAILS,
    'keyboard focus opens the details, and Esc closes them': IDLE_DETAILS,
    'missing keys turn the item into a setup warning that leads to the settings': IDLE_DETAILS,
    'a bot that is not running says so, and the settings show how to start the service': IDLE_DETAILS,
    'with the bot gone after the health check > a failed start toasts the reason and the details keep it': IDLE_DETAILS,
  },
  'egress-write-request.spec.ts': {
    'a merge a process sent reads as the merge with its PR, who sent it, and Yes or No':
      '"1 need you" sits in the sky bar in Calm (needsYouItem), not in the status section',
  },
  'fix-ci-all.spec.ts': {
    'Fix CI in the agent header sends one short message naming both failing PRs':
      "Calm header shows one PR chip; Fix CI and failing checks live in the chip's Linked PRs popover",
    'the header has no Fix CI while no linked PR fails':
      'Calm header shows one PR chip; per-PR groups with "ci pass" live in the chip\'s Linked PRs popover',
  },
  'focus-landing.spec.ts': {
    'Alt+1 focuses the EA chat box without starting a call':
      'New agent with Alt+N sits in the Calm sidebar, not in main',
    'Alt+N focuses the start page message box, which a plain load leaves alone':
      'New agent with Alt+N sits in the Calm sidebar, not in main',
  },
  'grid-list.spec.ts': {
    'the List toggle hides the agents list beside the grid and brings it back':
      'Calm keeps the agent list in the sidebar; the grid List toggle does not hide it',
  },
  'hint-touch.spec.ts': {
    'an agent row shows its hint on hover and still opens on a click':
      "row name match also hits the Calm row's Archive <title> button; use exact or the row's first button",
  },
  'hype-meters.spec.ts': {
    'a quiet host shows a calm bar that does not move':
      'Resources item folds into the Calm Status list behind the mark; reach it with reachStatusItem',
    'memory well used alone makes the bar rage too, and half use of either makes it flow':
      'Resources item folds into the Calm Status list behind the mark; reach it with reachStatusItem',
    'one bar stands for CPU and memory, and a full CPU alone makes it rage without a warning':
      'Resources item folds into the Calm Status list behind the mark; reach it with reachStatusItem',
    'the resources page meters flow and rage, and hold still for reduced motion':
      'Resources item folds into the Calm Status list behind the mark; reach it with reachStatusItem',
  },
  'import-sessions.spec.ts': {
    'imports a few ticked sessions together after reviewing each one':
      'Calm desktop has no list menu in main; its actions sit on the sidebar group headings',
    'imports one terminal session with its history, PR and an imported marker':
      'Calm desktop has no list menu in main; its actions sit on the sidebar group headings',
  },
  'interrupt.spec.ts': {
    'the composer queues messages while the agent works and interrupts only when asked':
      'Calm composer placeholder differs ("Message the agent; it reads it after this step")',
  },
  'limit-wait.spec.ts': {
    'an agent a plan limit stopped waits quietly with its reset time, and Continue now sends its message again':
      'expects a visible waiting for limit label; the Calm row says it through its glyph',
  },
  'long-lists.spec.ts': {
    'a long archived list mounts only the rows in view and scrolls to its last agent':
      'Calm desktop has no list menu in main; its actions sit on the sidebar group headings',
  },
}
