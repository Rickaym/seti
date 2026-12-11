import type { Pins } from './layout-pins.js'

/** Desktop tests, m to z, still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_M_Z: Pins = {
  'many-prs.spec.ts': {
    'an agent with 150 linked PRs keeps a one-line header and a working composer':
      'Calm header groups PRs as one chip plus "N more" in group "Pull requests", not per-PR groups',
    'a grid panel keeps the PR row to one line and opens the same list':
      'Calm grid tile header groups PRs as one chip plus "N more", not per-PR groups',
  },
  'memory-cap.spec.ts': {
    'the processes panel shows what the agent uses against its memory cap':
      "Processes is a row of the Calm header's More menu, not a header button",
  },
  'mods-views.spec.ts': {
    "a mod's agent tab opens beside the agent, and its side panel opens from the palette":
      "a mod's agent tab is a row of the Calm header's More menu, not a header button",
  },
  'notice-placement.spec.ts': {
    'on the start screen the stack keeps low and clears the centred box only where they meet':
      'Calm status sits in the sidebar; the stack should sit above the window bottom, not the status bar',
    'with nothing beneath it the stack sits just above the status bar':
      'Calm status sits in the sidebar; the stack should sit above the window bottom, not the status bar',
  },
  'notices-unified.spec.ts': {
    'a request in another workspace waits there and shows after switching':
      'Calm workspace count carries its description text ("1 needs you in another workspace")',
  },
  'notifications.spec.ts': {
    "a device without push is asked first, and each device shows its push service's last answer":
      'Push devices card in Calm settings shows no device Test button where the test looks for it',
  },
  'pinned.spec.ts': {
    'pinning an agent from its header lists it first and survives a reload':
      "Pin is a row of the Calm header's More menu, not a header button",
  },
  'pr-ci.spec.ts': {
    'Fix CI on the failing row of the linked PR list asks the agent':
      'Calm opens the linked PR list from the header chip popover; Fix CI is on its rows',
    'a failing chip shows how each check ended with its log, and Fix CI asks its own agent':
      "Calm header shows one PR chip; per-PR groups and check logs live in the chip's Linked PRs popover",
    'chips, list rows and palette rows open the PR on GitHub in a new tab':
      'Calm header chip is a button opening the PR list; the GitHub links are on the popover rows',
  },
  'pr-picker-lazy.spec.ts': {
    'the picker mounts rows in batches and loads detail only for the rows it mounted':
      'Link PR sits in the Calm chip popover or the header More menu, not as a header button',
    'the picker shows the last known list at once, says it is refreshing, then shows the new one':
      'Link PR sits in the Calm chip popover or the header More menu, not as a header button',
  },
  'pr-previews.spec.ts': {
    'the PR previews mod links a PR to its preview host and proxies it; off, both are gone':
      'preview chip shows on rows of the Calm Linked PRs popover, not on a per-PR header group',
  },
  'pr-quiet-updates.spec.ts': {
    'records the comment an agent posted itself and hands it only the one someone else wrote':
      'Calm header shows one PR chip in group "Pull requests"; no per-PR "Pull request web#5" group',
  },
  'pr-status-late.spec.ts': {
    'a chip says its status is loading, and shows it once GitHub answered later':
      'Calm header PR chip is a button without the per-PR link; loading state shows in the popover rows',
    'a status lookup that fails is asked again instead of leaving the chip without one':
      'hover target is the classic per-PR link; Calm has one chip that re-renders as statuses load',
  },
  'pr-title-scroll.spec.ts': {
    'hovering an overflowing PR title scrolls it to the end and back; a short one holds still':
      'Link PR is in the Calm header More menu, not a header button (pickMore)',
    'with reduced motion an overflowing PR title holds still and keeps its tooltip':
      'Link PR is in the Calm header More menu, not a header button (pickMore)',
  },
  'pr-updates.spec.ts': {
    'hands new PR comments to the agent as one update, and drops a PR with its merge comment':
      'Calm header shows the first PR chip plus N more and a Linked PRs popover, not every chip',
  },
  'processes.spec.ts': {
    'lists the background shell an agent started, with its output, and stops it':
      'Calm puts Processes in header More; running shows as an aria-hidden dot, count only in menu',
    'marks a background shell Claude Code stopped at its time limit':
      'Calm has no processes-badge; the running dot sits on More actions (Processes row has the count)',
  },
  'prs-any-repo.spec.ts': {
    'a PR in a repo Seti has no checkout of shows its status, takes Fix CI and can be linked':
      'Calm header PR chip is not a group named Pull request X; expectHint target not found',
  },
  'pwa.spec.ts': {
    'the theme colour follows the chosen scheme':
      'Calm palette sets other theme-color values (#22201d); expected colours are classic ones',
  },
  'questions-drawer.spec.ts': {
    "an agent's header opens a drawer with only its questions, which takes turns with Files":
      'Calm opens requests as an agent panel tab; no Resize requests splitter beside the reply box',
    "the grid's compact header opens the drawer in the dock beside the grid":
      'Calm grid tile shows its requests as cards in the tile; its header has no requests button',
  },
  'questions.spec.ts': {
    "Skip dismisses an agent's questions, it goes on, and the page opened directly closes to the list":
      'Calm Requests is a primary section: no Back, stays on #requests when emptied',
    'the page stays while questions remain, and Back returns to where the user came from':
      'Calm Requests is a primary section: no Back, stays on #requests when emptied',
    'two agents ask through AskUserQuestion and one Submit all answers both':
      'Calm Requests is a section that stays on #requests after the last answer',
  },
  'reconnecting.spec.ts': {
    'a lost link shows one quiet Reconnecting item, keeps the list, raises no toast and clears itself':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
    'a proxy answering 502 while Seti restarts reads as Reconnecting, with no toast':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
    'an error the server answers with raises one toast that goes once the list loads again':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
    'polls the server never answers time out into the same Reconnecting item':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
  },
  'requests-section.spec.ts': {
    'Requests sits below Agents in the sidebar with no digit, and stays while none are open':
      'Calm sidebar rows are Home, Requests, EA; Agents is the list below, not a row',
    'the old #questions and #agents/questions addresses open Requests and leave no entry':
      'Calm Requests is a primary section: no Back, stays on #requests when emptied',
    'the row counts pending requests, the Agents list offers no Requests, and the agent opens its drawer':
      'counts the classic Agents header buttons; the Calm sidebar header differs',
  },
  'requests.spec.ts': {
    'one panel answers a question, an access request, a plan, a tool call and a note, counting down':
      'Calm Requests groups have no Open agent button with the classic text',
  },
  'resilience.spec.ts': {
    'a crashed section offers a reload and the rest of the app keeps working':
      'Calm Context lists sit in the sidebar takeover (h2 Context there), not an h1 in main',
    'a linked PR with a null preview leaves the agent header and the rest of the app usable':
      'Calm header shows the first PR chip plus N more and a Linked PRs popover, not every chip',
  },
  'resizable-panes.spec.ts': {
    'the group chat, Files and Processes panels resize from their left edge':
      'group chat drag lands 4px short in Calm (460 vs 464); expected widths need Calm values',
  },
  'revisions.spec.ts': {
    'context pack history shows an agent change and its reason, and opening it clears the marker':
      'Calm Context rows sit in the sidebar takeover; the changed-by-agent mark is there, not in main',
  },
  'rewind.spec.ts': {
    'Esc Esc opens Rewind and rewinds the conversation to an earlier prompt':
      'Calm reply box has a short placeholder; key hints show under the box instead',
    'Esc stops a running shell command': 'Calm reply box has a short placeholder; key hints show under the box instead',
    'Esc stops a running turn once, unless a dialog takes it, and sends what was queued':
      'Calm reply box has a short placeholder; key hints show under the box instead',
  },
  'sandbox.spec.ts': {
    'task sandbox > lists the MCP servers sandboxed agents can use, with their state and no token':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
    'task sandbox > the settings page turns the sandbox off and on, edits the allowlist and is audited':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
    'task sandbox > unsandboxed tasks carry a badge and refused accesses show in the transcript':
      'Calm row name starts with its status glyph, so /^title/ misses; the Unsandboxed badge is there',
    'task sandbox > unsaved sandbox edits ask before leaving the page':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
  },
  'second-opinion.spec.ts': {
    "a light review of a linked PR folds under that PR's row in the list":
      'Calm N more PRs button is named "1 more pull request", not ending in more; list is a popover',
  },
  'secret-questions.spec.ts': {
    'an agent asks for a secret and gets only the path of the file the user filled':
      'Calm Requests is a primary section: no Back, stays on #requests when emptied',
  },
  'settings.spec.ts': {
    'settings pages take no letter keys and the section chords still leave them':
      'Calm desktop has no Agents section button, so no control announces Alt+3',
    'status bar items open their settings pages':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
    'the settings list opens every page in its group':
      'Calm settings list sits in the sidebar takeover (h2 Settings), not an h1 in main',
  },
  'share-target.spec.ts': {
    'New agent carries the files and the message to the start page':
      'Calm sidebar also has New agent; scope the Share page New agent to main',
    'a share lands on the Share page and goes to the picked agent with its files':
      'Calm Share page adds an h2 Share with an agent; heading Share needs exact',
    'signed out > a share waits through sign-in, then shows':
      'Calm Share page adds an h2 Share with an agent; heading Share needs exact',
  },
  'shell.spec.ts': {
    'Alt with a section digit opens it, numbered down the sidebar, and bare digits do not':
      'Calm sections differ: Home, Requests, EA rows plus Tools; no Agents row, other digit order',
    'Seti opens on Home with the EA first in the sidebar, and a #home link opens Home':
      'Calm sidebar puts Home first and EA third, not EA first',
    'deep links open the matching section':
      'Calm Context lists sit in the sidebar takeover (h2 Context there), not an h1 in main',
    'sidebar navigates to every section':
      'Calm Context lists sit in the sidebar takeover (h2 Context there), not an h1 in main',
    'status bar shows the work and health groups and the API item':
      'status item folds into the Calm Status list; reach it with reachStatusItem',
  },
  'shortcut-guide.spec.ts': {
    'Ctrl+/ opens and closes the guide from anywhere, and ? only types':
      'Calm guide draws keys as separate kbd caps (CtrlK), so text Ctrl+K does not match',
    'list rows show the title and the status on one line, the place and age on hover':
      'Calm row holds the row button and Archive <title>; name: title matches both',
  },
  'shortcuts.spec.ts': {
    'an open dialog keeps the app chords from the page behind it':
      'Calm desktop New agent is in the sidebar, not in main; #agents shows the start page',
    'bare letters type or do nothing; Alt chords act from anywhere, a field included':
      'Calm desktop New agent is in the sidebar, not in main; #agents shows the start page',
    'icon buttons name their Alt chords and no control draws an access letter':
      'Calm desktop New agent is in the sidebar, not in main; #agents shows the start page',
  },
  'side-chat.spec.ts': {
    '/btw in the composer asks mid-turn in the side chat and sends nothing to the agent':
      'Calm has no header Stop; Stop replaces Send in the reply box',
    "Ask answers from the agent's session in a dock, with follow-ups kept, and leaves its chat alone":
      'Calm agent header always has More actions; the classic header had none',
    'a side chat answers mid-turn without stopping the agent, and closing lets the answer finish':
      'Calm has no header Stop; Stop replaces Send in the reply box',
  },
  'stale-build.spec.ts': {
    'a panel that still fails after the reload offers Reload instead of the raw error':
      'expects the Context h1 in main; Calm draws the Context list in the sidebar takeover',
    'a panel whose file a deploy replaced reloads the page once and then shows':
      'expects the Context h1 in main; Calm draws the Context list in the sidebar takeover',
  },
  'start-page.spec.ts': {
    'an agent starts straight from the agents page, in a preset colour':
      'Calm row has the row button and Archive; [data-task-id] button needs .first() or data-row-nav',
    'the agents page opens on the start page, which greets the user':
      'Calm desktop New agent is in the sidebar, not in main; #agents shows the start page',
    'the placeholder name "there" greets without a name':
      'Calm greeting ends with a period (Your move.), so exact Your move misses',
    'the start button looks off until there is a message, then takes the primary colour':
      'Calm Start agent button uses its own muted look, not bg-muted text-muted-foreground',
    'the start page opens from another section, by address and from the sidebar':
      'Calm Context lists sit in the sidebar takeover (h2 Context there), not an h1 in main',
  },
  'status-bar.spec.ts': {
    'account usage marks a weekly level under the 5-hour fill and keeps a hot model window apart':
      'Calm folds account usage into the Status list or account slot; reach it with reachStatusItem',
    'sandbox off is a warning icon and auto permission mode is a plain one, each says its state on hover':
      'Calm keeps Sandbox and Permission mode in the Status list behind the mark unless flagged',
    'the API hint measures latency to Seti only while it shows, and reports the live stream':
      'Calm keeps API up in the Status list behind the health mark; open it via reachStatusItem',
    'the bar keeps work on the left and health past a hairline, with no per-state agent counts':
      "asserts the classic bar's work/health groups and hairline; Calm Status section has mark plus list",
    'warnings colour their item on the bar, only a critical one fills it, and items are 24px tall':
      'classic bar item colours and 24px height; Calm items live in the Status section lines and list',
  },
  'status-line.spec.ts': {
    'an agent status shows on its row and its headers, whole on hover, and clears when the turn ends':
      'Calm row has a row button and an Archive button; hint lists title, status and line; use .first()',
  },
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
      'Calm sky bar labels the app Seti in plain text, not the SETI logo the test measures',
    'the header keeps its height from the top edge, under the title bar, clear of the window buttons':
      'Calm sky bar labels the app Seti in plain text, not the SETI logo the test measures',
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
