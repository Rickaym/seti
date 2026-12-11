import type { Pins } from './layout-pins.js'

/** Tests that run classic because Calm lacks what they check or gets it wrong, with the gap. */
export const CALM_GAPS: Pins = {
  'agent-room.phone.spec.ts': {
    'the agent header matches the terminal bar, and the terminal opens from More':
      'Calm phone terminal bar is 60px tall while the Calm phone agent header is 56px',
    'with the notch and home indicator the header, reply box and status bar stay clear of both':
      'Calm phone agent view ignores the bottom safe area: Send sits under the home indicator',
  },
  'blobs.spec.ts': {
    'the legend draws its statuses as blobs while the list shows them':
      'Calm desktop has no Shortcuts button in the sidebar; the guide opens only by chord',
  },
  'changelog.phone.spec.ts': {
    'on a phone the menu carries the news dot to the About page in Settings that fits the screen':
      "Calm phone More tab carries no news dot for unread What's new",
  },
  'edge-to-edge.phone.spec.ts': {
    'without edge to edge, the dark system bars match the header and status bar':
      'the Android status and navigation bar colours in res/values stay classic, not the Calm sky bar',
    'without edge to edge, the light system bars match the header and status bar':
      'the Android status and navigation bar colours in res/values stay classic, not the Calm sky bar',
  },
  'files-search.spec.ts': {
    'Files search finds names and text and opens what it finds':
      'Esc in Files text search drops the marked line in the Calm panel',
  },
  'own-messages.spec.ts': {
    'steps back through your own messages past the loaded page, then forward to the latest':
      'Previous message of yours leaves the ask about 400px down the Calm transcript instead of at its top',
  },
  'pad-tabs.phone.spec.ts': {
    'on a phone pads are tabs: add, type, switch, and a reload keeps both':
      'Calm phone pad tab is 32px tall, under the 44px touch target (New pad is fine)',
  },
  'pad-tabs.spec.ts': {
    'the tabs, New pad and the tab menu sit in the window header, one row high':
      'Calm pad window: the tab strip runs 2.5px below the 32px header row',
  },
  'resizable-panes.spec.ts': {
    'a drag stops at the pane limits':
      'Calm sidebar (agent list, settings list) has no resize splitter; width fixed at 18rem',
    'splitters take arrow keys, Home and End, and the keyed width persists':
      'Calm sidebar (agent list, settings list) has no resize splitter; width fixed at 18rem',
    'the agent list resizes by drag, keeps its width across a reload and resets on double-click':
      'Calm sidebar (agent list, settings list) has no resize splitter; width fixed at 18rem',
  },
  'runbook-reach.spec.ts': {
    'a grid terminal panel has the Runbook icon and Find, and the chord pastes into the focused panel':
      'Calm Terminals tool opens the Terminals page; nothing adds a terminal tile to the grid from the sidebar',
  },
  'share-follow.phone.spec.ts': {
    'a phone shares a file that then changes, and the link shows the change':
      'Calm share dialog on a phone: the Follow file label is 38px tall, under the 44px touch target',
  },
  'share-render.phone.spec.ts': {
    'a phone shares an HTML file, which renders as its page and fits the phone':
      'Calm share dialog on a phone has a 38px control, under the 44px touch target',
  },
  'shell.spec.ts': {
    'theme toggle switches and remembers the dark class':
      'Calm desktop has no Dark mode toggle; only the phone More page has one',
  },
  'shortcut-guide.spec.ts': {
    'the guide button hint closes with the guide and with the page':
      'Calm desktop has no Shortcuts button in the sidebar; guide only via Ctrl+/ and the palette',
    'the sidebar button opens a guide that lists every chord and no bare letter':
      'Calm desktop has no Shortcuts button in the sidebar; guide only via Ctrl+/ and the palette',
  },
  'vim-mode.spec.ts': {
    'Vim mode stops on a terminal panel, i enters its shell and Ctrl+\\ n leaves it':
      'Calm Terminals tool opens the Terminals page; nothing adds a terminal tile to the grid from the sidebar',
    'with Vim mode off, single keys type or do nothing':
      'with Vim mode off, plain key presses scroll the Calm transcript about 300px',
  },
  'whats-new.phone.spec.ts': {
    "on a phone What's new is part of Seti: no switch, and its dot and About page stay":
      "Calm phone More tab carries no What's new dot (only the Settings tile inside More does)",
  },
  'wordmark.spec.ts': {
    'hovering the logo spells out SETI over the band without moving it, and leaving folds it back':
      'Calm sky bar has a plain Seti label: no SETI wordmark that spells out its phrase on hover',
    'keyboard focus spells out SETI and Escape folds it back':
      'Calm sky bar has a plain Seti label: no SETI wordmark that spells out its phrase on focus',
    'the spelled-out phrase keeps the logo ink, with no accent colour or glow':
      'Calm sky bar has no SETI wordmark, so the spelled-out phrase and its ink do not exist',
    'with reduced motion the phrase still shows on hover':
      'Calm sky bar has no SETI wordmark, so the reduced-motion phrase on hover does not exist',
  },
}
