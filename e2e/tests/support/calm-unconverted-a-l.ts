import type { Pins } from './layout-pins.js'

const IDLE_DETAILS =
  'Calm has no EA details between calls: the EA row shows setup or a failed call, its page calls and opens settings'

/** Desktop tests, a to l, still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_A_L: Pins = {
  'adaptive-polling.spec.ts': {
    'offline shows a quiet API state, sends no polls, and catches up once back online':
      'API item sits in the Calm Status list behind the health mark; use reachStatusItem or healthSheet',
    'repeated /tasks polls answer 304 while nothing changed':
      'API item sits in the Calm Status list behind the health mark; use reachStatusItem or healthSheet',
  },
  'agent-asking.spec.ts': {
    'an agent whose turn ends on a question joins Needs you until the user opens it':
      'reads the asks you line in main; Calm desktop rows sit in the sidebar tray',
  },
  'agent-bypass.spec.ts': {
    'Bypass is off by default, turns on for the chosen hours with a header badge, and turns off':
      'Bypass badge sits after the title in the Calm header row; hover target and hint need a recheck',
  },
  'agent-colours.spec.ts': {
    'a preset or a typed hex marks the row, header, grid frame and reply box, persists, and None clears':
      'Calm row holds the row button and Archive; take the first button; Calm header has no tint to check',
  },
  'agent-grid-perf.spec.ts': {
    'nine agents open in the grid with one request of each kind, light renders and quiet idle panels':
      'Calm desktop puts the Context heading in the sidebar takeover (h2), not main',
  },
  'agent-grid.spec.ts': {
    'the grid toggles from the header, Alt+G, the palette and the list, with no presets left':
      'grid bar sits under the Calm agent header row, not level with a classic header',
  },
  'agent-header-pr-row.spec.ts': {
    'a linked PR brings the PR row back with Link PR at its end, and a status alone shows no Link PR':
      'Calm header has no .agent-rule ancestor or PR row; current PR sits in the header tools',
    'an agent with no PRs has a one-row header with Link PR among its actions':
      'Calm header has no .agent-rule ancestor; Link PR is in the header More menu',
    'a framed agent with no PRs has a one-row header, and Link PR opens the picker':
      'Calm grid tile header shows one PR chip plus "N more"; Link PR is in the tile More menu',
  },
  'agent-header.spec.ts': {
    'header buttons show their words in a wide pane, and an empty transcript says how to start':
      'Calm header has no worded Find button; Find is in the header More menu',
    'the title and actions share a row and the PR line spans the header under both':
      'Calm header shows the current PR and an N more button, not every PR chip',
  },
  'agent-list-archive.spec.ts': {
    'Archive on a row is reachable from the keyboard':
      'Calm row holds the row button and Archive; take the first button before focusing',
    "Archive takes the last mark's place, covers nothing and moves nothing, Blobs off":
      'row-marks layout reads the classic row; Calm row shows steps only while running',
    "Archive takes the last mark's place, covers nothing and moves nothing, Blobs on":
      'row-marks layout reads the classic row; Calm row shows steps only while running',
    'a row shows Archive on hover, archives the open agent in one click and Undo restores it':
      'expects the agent title heading in the list; Calm sidebar rows carry no heading',
  },
  'agent-list-header.spec.ts': {
    'the Agents header keeps to view, filter, new and one menu, and fits the narrowest list':
      'Calm sidebar has no Agents header; its list actions sit on the group headings',
    'the list menu works from the keyboard and switches to the archived list and back':
      'archived list opens in the Calm sidebar, not in main',
  },
  'agent-sheet-layout.spec.ts': {
    'the agent settings stack lists under their labels, and Nightly sits in the Session tab':
      'Calm setting rows stretch the label box up to the switch; measure the label text',
  },
  'agent-todos.spec.ts': {
    'an agent without todos shows no strip, and its subagents open from a header button':
      'Calm header has no Find button; Find in this chat is in the header More menu',
    "the todo strip follows the agent's own list live, with its status lights":
      'Calm puts the plan in the agent header row (calm-plan), not a todo-strip under it',
  },
  'agent-triage.spec.ts': {
    'agents that need you come first, newest failure first, above pinned agents':
      'Calm desktop agent list is in the sidebar, not main; use agentList (Filter agents button)',
    'each status has its own named shape':
      'Calm desktop agent list is in the sidebar, not main; use agentList (Filter agents button)',
    'filters by title, repo and status words, with Alt+/ to focus and Esc to clear':
      'Calm desktop agent list is in the sidebar, not main; use agentList (Filter agents button)',
    'opening an agent that needs you takes it out of Needs you and the status bar count':
      'reads the agent row in main; Calm desktop rows sit in the sidebar (agentList)',
  },
  'agent-unseen.spec.ts': {
    'an agent that finishes while another is open shows a dot until it is opened':
      'hovers a classic row; the Calm sidebar row re-renders under the pointer',
  },
  'archive.spec.ts': {
    'archives an agent from its settings, shows it read-only and restores it':
      'Calm archived header says "Archived" in its row, not a lowercase archived pill',
  },
  'blobs.spec.ts': {
    'Blobs puts a bookmark blob in place of each bar and marker, same names, and toggles live':
      'Calm row has no gradient colour bar and holds two buttons; assert the Calm accent',
    'Needs you off brings back its bars and markers with titles still lined up':
      'Calm row bars and markers differ from classic; count the Calm glyph and tick',
    'size applies live from the settings page, inside the row and at the same height':
      'Calm row holds the row button and Archive; take the first button for the aria snapshot',
  },
  'calm-chrome.spec.ts': {
    'signed out > with the Calm layout off the sign-in page keeps its card':
      'classic-only test inside "signed out"; add "signed out > ..." to CLASSIC_ONLY',
  },
  'calm-layout.spec.ts': {
    'the current section reads in the selection colour in Calm and in the primary one in classic':
      'starts in classic and turns Calm on; belongs in CLASSIC_ONLY',
  },
  'calm-subagents.spec.ts': {
    'with the Calm layout off a subagent keeps the classic header and strip':
      'classic-only test added by #672; add to CLASSIC_ONLY',
  },
  'channel-delivery.spec.ts': {
    'each delivery choice of a subscription decides when the agent gets the update':
      'Calm queued line has no data-waiting; read its queued and until text',
  },
  'chat-search.spec.ts': {
    'opens find from the header button, and Back to latest keeps find open':
      'Calm header has no chat-find-open button; Find in this chat is in the More menu',
  },
  'claude-logins.spec.ts': {
    'saves two logins, switches from the status bar and Ctrl+K, and restarts an agent on its next turn':
      'Claude account item may fold into the Calm Status list; use reachStatusItem',
  },
  'codex-agent.spec.ts': {
    "a Codex agent's request offers Allow and Deny only, and its settings say what it lacks":
      'Calm reply placeholder is shorter ("Message the agent..."); assert the Calm wording',
  },
  'codex-tool-rows.spec.ts': {
    'Codex commands show without their shell wrapper, and edits show the file and its diff':
      'Calm reads the command as the call sentence; tool-summary holds only the detail',
  },
  'compacting.spec.ts': {
    'a /compact turn shows one live compaction line, and the result after a reload':
      'Calm reply placeholder is shorter ("Message the agent..."); assert the Calm wording while compacting',
    'auto compaction shows live, then its boundary or the end of the turn clears it':
      'Calm reply placeholder is shorter ("Message the agent..."); assert the Calm wording while compacting',
  },
  'composer.spec.ts': {
    'task composer > the hint is the placeholder and the paper clip shares the row with the box':
      'Calm reply placeholder is shorter ("Message the agent..."); assert the Calm wording',
  },
  'copy-buttons.spec.ts': {
    'the turn-end line copies the turn reply without hover and stays one line tall':
      'Calm type scale makes the turn-end line 17.3px; still one line',
  },
  'cpu-cap.spec.ts': {
    'the processes panel shows what the agent uses against its CPU cap':
      'Calm opens Processes from the header Panel or More menu, not a Processes button',
  },
  'credentials.spec.ts': {
    'credentials > a running agent switches credentials from its details without waiting for the turn':
      'Calm reply placeholder is shorter ("Message the agent..."); assert the Calm wording for a running agent',
  },
  'daylight.spec.ts': {
    'header band spans the day from the logo to the header end and names the day in its label':
      'Calm sky bar replaces the classic daylight band (see sky-bar.spec)',
  },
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
