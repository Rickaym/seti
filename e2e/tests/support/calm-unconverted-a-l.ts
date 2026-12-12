import type { Pins } from './layout-pins.js'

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
  'fix-ci-all.spec.ts': {
    'Fix CI in the agent header sends one short message naming both failing PRs':
      "Calm header shows one PR chip; Fix CI and failing checks live in the chip's Linked PRs popover",
    'the header has no Fix CI while no linked PR fails':
      'Calm header shows one PR chip; per-PR groups with "ci pass" live in the chip\'s Linked PRs popover',
  },
  'grid-list.spec.ts': {
    'the List toggle hides the agents list beside the grid and brings it back':
      'Calm keeps the agent list in the sidebar; the grid List toggle does not hide it',
  },
  'hint-touch.spec.ts': {
    'an agent row shows its hint on hover and still opens on a click':
      "row name match also hits the Calm row's Archive <title> button; use exact or the row's first button",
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
