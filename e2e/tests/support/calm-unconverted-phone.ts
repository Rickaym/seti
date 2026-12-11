import type { Pins } from './layout-pins.js'

/** Phone tests still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_PHONE: Pins = {
  'agent-colours.phone.spec.ts': {
    'a phone colours an agent with a preset or a typed hex and the header takes it':
      'Calm header draws on the plain page with no .agent-tint; check the colour on the row tick',
  },
  'agent-header-fit.phone.spec.ts': {
    'the busiest agent header keeps one 44px row on a 360px phone with its title and controls in reach':
      'Calm phone header shows the PR line instead of the light when PRs exist; PRs live in More',
  },
  'agent-header-pr-row.phone.spec.ts': {
    'with 0 PRs the phone header is one row and Link PR opens the picker':
      'Calm phone header row is 56px (two-line name and line), not the classic 45px',
    'with 1 PRs the phone header is one row and Link PR opens the picker':
      'Calm phone header row is 56px (two-line name and line), not the classic 45px',
  },
  'agent-header.phone.spec.ts': {
    'the agent header is the terminal bar: back, status, title and two actions in one row':
      'Calm phone header row is 56px, not the classic 45px terminal bar height',
    'the overflow sheet renames, pins and opens files and processes':
      'Calm opens Processes in the agent panel, not a Processes dialog',
  },
  'agent-list-archive.phone.spec.ts': {
    'on a phone Archive on every row covers none of its marks, Blobs off':
      'Calm row shows the step count only while running and lays marks out differently',
    'on a phone Archive on every row covers none of its marks, Blobs on':
      'Calm row shows the step count only while running and lays marks out differently',
  },
  'agent-room.phone.spec.ts': {
    'a busy agent on a 320px phone keeps its title, Stop and every control at 44px':
      'Calm phone header has no needs-you-badge testid or Stop button; Stop is in More or the box',
    'the agent view keeps the status bar and still gives the chat most of the screen':
      'Calm phone agent view has no status section; status lives on the More page',
  },
  'agent-sheet-layout.phone.spec.ts': {
    'on a phone the agent settings stack lists under their labels, fade where they scroll, and Nightly sits in the Session tab':
      'Calm setting rows stretch the label box up to the switch; measure the label text',
  },
  'agent-todos.phone.spec.ts': {
    "a phone shows the agent's todos full width under its header":
      'Calm puts the plan on the header second line, not full width under the header',
  },
  'away-modes.phone.spec.ts': {
    'on a phone, Flow is picked as Away turns on, and Missed shows what it allowed and held':
      'Calm phone keeps status items on the More page; use reachStatusItem (Away item)',
  },
  'away.phone.spec.ts': {
    'Away is one tap on a phone, answers requests and leaves them in Requests, one line each':
      'Calm phone keeps status items on the More page; use reachStatusItem (Away item)',
  },
  'blobs.phone.spec.ts': {
    'every size stays whole inside its row down to a 320 px screen':
      'Calm row draws the glyph and tick, not the classic marker inside the row button',
    'on a phone, rows show bookmark blobs with the same names and height, and toggle live':
      'Calm row has no gradient colour bar; the blob is the row accent and the tick',
  },
  'calm-layout.phone.spec.ts': {
    'the phone turns the Calm layout on and off from Settings, General':
      'tests the switch from off; belongs in CLASSIC_ONLY (needs the classic start)',
  },
  'channel-delivery.phone.spec.ts': {
    'each delivery choice works on a phone and decides when the agent gets the update':
      'Calm queued line has no data-waiting; read its queued and until text',
  },
  'claude-logins.phone.spec.ts': {
    'switches the Claude login from the status bar on a phone, and the logins fit the screen':
      'Calm phone keeps status items on the More page; use reachStatusItem (active login)',
  },
  'codex-agent.phone.spec.ts': {
    "a phone shows a Codex agent's request with Allow and Deny only":
      'Calm reply placeholder is shorter ("Message the agent..."); assert the Calm wording',
  },
  'codex-tool-rows.phone.spec.ts': {
    "a Codex agent's command and edit rows fit a phone, closed and open":
      'Calm tool lines are sentences, not details/summary rows; open them the Calm way',
  },
  'command-palette.phone.spec.ts': {
    'opens the palette as a full screen sheet with one tap on the header search':
      'Calm phone has no header search; Search sits at the top of More',
  },
  'copy-buttons.phone.spec.ts': {
    'copy buttons show without hover on a phone, with Copy reply on the turn-end line':
      'Calm type scale makes the turn-end line 17.3px; still one line',
  },
  'demo.phone.spec.ts': {
    'a visitor on a phone enters the demo, reads that it is not real and answers an agent':
      "Calm phone lands on Home; needsYouList takes only the Agents tab tray, Home's Needs you strip holds it",
  },
  'disk-health.phone.spec.ts': {
    'on a phone a filling disk turns Health amber':
      'healthButton needs More open on a Calm phone; Status mark (or failure mark in the strip) carries the tone',
    'on a phone a nearly full disk turns Health red and its row opens Storage':
      'healthButton needs More open on a Calm phone; Status mark (or failure mark in the strip) carries the tone',
  },
  'draw-reach.phone.spec.ts': {
    'on a phone, Draw turned on in Settings offers New drawing at once and asks which agent':
      'Search is not in the Calm phone strip; it sits in the More page header',
  },
  'ea-audio.phone.spec.ts': {
    'the call sheet holds only the call buttons, and the settings switch the microphone mid-call':
      'EA call item lives in the More page status block on a Calm phone; open More (reachStatusItem) first',
  },
  'ea-reroute.phone.spec.ts': {
    'a headset that connects and Audio in the call sheet both move the call without a reconnect':
      'EA call item lives in the More page status block on a Calm phone; open More (reachStatusItem) first',
    'on Android a saved phone microphone gives way to a Bluetooth headset':
      'EA call item lives in the More page status block on a Calm phone; open More (reachStatusItem) first',
  },
  'edge-to-edge.phone.spec.ts': {
    'turned sideways, the header clears the status bar and the cutout':
      'measures statusBar at the bottom; a Calm phone has the tab bar there and no status bar outside More',
    'with gesture navigation the app fills the screen and keeps controls off the system bars':
      'measures statusBar at the bottom; a Calm phone has the tab bar there and no status bar outside More',
    'with three-button navigation the app fills the screen and keeps controls off the system bars':
      'measures statusBar at the bottom; a Calm phone has the tab bar there and no status bar outside More',
  },
  'field-find.phone.spec.ts': {
    'the group chat box has a Find button on a phone that finds and replaces, and it fits':
      'group chat opens from the More tile on a Calm phone; sectionNav union is ambiguous for boundingBox',
  },
  'file-mentions.phone.spec.ts': {
    'a tap on a file chip or card opens Files, and the chip is a full touch target':
      'Calm file chip draws 22px tall; test bound wants under 22px (half the 44px target)',
  },
  'hype-meters.phone.spec.ts': {
    'memory pressure warns in the Health sheet, beside its count, even with a full CPU':
      'Calm Status mark is named "Status: ..." and sits under More on a phone, not "Health: ..."',
    'memory well used alone lights the Health sheet bar, and reduced motion holds it still':
      'Calm Status mark is named "Status: ..." and sits under More on a phone, not "Health: ..."',
    'the Health sheet shows one bar lit by a busy CPU, with both numbers, and the page fits':
      'Calm Status mark is named "Status: ..." and sits under More on a phone, not "Health: ..."',
  },
  'ios.phone.spec.ts': {
    'the app badge follows the Needs you count':
      'Needs you count sits in the Calm sky strip (needsYouItem), not in the status section',
    'the header, drawer and status bar clear the notch and the home indicator':
      'Calm phone has a tab bar and More instead of the drawer and bottom status bar',
    'the terminal key bar sits on the status bar without a second inset':
      'Calm phone has no status bar under the terminal; check the key bar against the safe area instead',
  },
  'keep-keyboard.phone.spec.ts': {
    'tapping Send in the group chat on a phone keeps its box focused':
      'group chat opens from the Group chat tile under More on a Calm phone, not a header toggle',
  },
  'knowledge.phone.spec.ts': {
    'on a phone the user finds proposals from the menu badge and approves or rejects them':
      'Calm Edit button reads "Edit, then approve", so name Approve matches two buttons; use exact',
  },
  'mobile-layout.phone.spec.ts': {
    'the drawer, group chat and EA sheet fit a phone':
      'Calm phone has More instead of the drawer, and Group chat is a More tile, not a header toggle',
  },
  'mods.phone.spec.ts': {
    'the phone lists mods, turns one on, opens its section and settings, and turns it off':
      'Calm phone hides the tab bar (More) on a settings detail page; go back first',
  },
  'notice-placement.phone.spec.ts': {
    'on a phone the bar floats a gap above the status bar with no reply box':
      'Calm phone bottom is the tab bar, not a status bar; measure the gap above it',
  },
  'notices-phone.phone.spec.ts': {
    'during an EA call the bar stays clear of the call controls':
      'EA call item lives in the More page status block on a Calm phone; open More (reachStatusItem) first',
  },
  'notices-unified.phone.spec.ts': {
    'on a phone, a request in another workspace waits there and shows after switching':
      'Calm workspace count carries its description text ("1 needs you in another workspace")',
  },
  'phone.spec.ts': {
    'a tap on EA opens a sheet whose call lasts across sections and the drawer':
      'EA call item lives in the More page status block on a Calm phone; open More (reachStatusItem) first',
    'resources lists tasks as cards, and the status bar folds the warning into Health':
      'Calm Status mark is named "Status: ..." and sits under More on a phone, not "Health: ..."',
    'settings is a list whose pages open full screen with a back button':
      'Calm Status mark is named "Status: ..." and sits under More on a phone, not "Health: ..."',
    'the sidebar is a drawer that closes on a section change':
      'Agents is a tab of the Calm tab bar, not a More row; More holds tools, status and settings',
  },
  'processes.phone.spec.ts': {
    'the processes panel fits a phone, with its output and stop buttons in reach':
      'Calm More actions > Processes opens the agent panel Processes tab, not a Processes dialog',
  },
  'push-health.phone.spec.ts': {
    'on a phone failing push turns Health amber and its row opens Notifications':
      'Calm phone status items live in the More block; open More (reachStatusItem)',
  },
  'questions.phone.spec.ts': {
    'on a phone the Requests page goes back, and one Submit all answers two agents and closes it':
      'Calm Requests is a primary section: no Back, stays on #requests when emptied',
  },
  'queued-stop.phone.spec.ts': {
    'Stop with a message queued hands it over on a phone without a stop notice':
      'Calm has no header Stop; Stop replaces Send in the reply box',
  },
  'reconnecting.phone.spec.ts': {
    'a lost link on a phone turns Health into one Reconnecting item, with no toast and the list kept':
      'Calm phone status items live in the More block; open More (reachStatusItem)',
  },
  'requests-section.phone.spec.ts': {
    'on a phone the menu counts pending requests, the Agents list offers none, and the agent opens its drawer':
      'Calm Requests is a tab that stays on #requests; the test expects a return to #home',
    'on a phone the menu lists Requests below Agents, with no count while none are open':
      'Calm phone tabs are Agents, Home, Requests, More; EA sits under More',
  },
  'requests.phone.spec.ts': {
    'on a phone one thumb answers a question, an access request, a plan and a note, and the page closes':
      'Calm Requests is a tab that stays open when emptied; the test expects #agents',
  },
  'secret-questions.phone.spec.ts': {
    'on a phone the user enters a secret on the Requests page and the agent gets its path':
      'Calm Requests is a primary section: no Back, stays on #requests when emptied',
  },
  'share-target.phone.spec.ts': {
    'a phone share picks an agent by touch and sends the files with the message':
      'Calm Share page adds an h2 Share with an agent; heading Share needs exact',
  },
  'stale-build.phone.spec.ts': {
    'a phone with unsaved changes keeps the page and offers Update':
      'Calm phone status items live in the More block; open More (reachStatusItem)',
  },
  'subtasks.phone.spec.ts': {
    'the phone header shows PRs, and the More sheet lists the subagents':
      'Calm phone header has no prs-button; Pull requests is a row of More actions (openAgentPrs)',
  },
  'sw-deploy.phone.spec.ts': {
    'a phone with a draft gets Update in the status bar and keeps the draft':
      'Calm phone has no standing status bar; status sits in More and Update in the sky strip',
    'an app that resumes its old page moves to the new build once it is back in front':
      'Calm phone has no standing status bar; status sits in More and Update in the sky strip',
  },
  'team-active.phone.spec.ts': {
    '@active suggests its reach and mentions the agents that worked today on a phone':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
  },
  'team-chat-phone.spec.ts': {
    'Copy reply shows without hover on a phone and copies the message source':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
    'opens the group chat as a full-height sheet on a phone':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
    'the group chat starts closed after a reload and closes on navigation':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
  },
  'team-chat-send.phone.spec.ts': {
    'Send on a phone clears the box and shows the message at once':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
    'a refused send on a phone puts the text back with a failure toast':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
  },
  'team-direct.phone.spec.ts': {
    'a direct message shows on a phone with its recipient, and the filter hides it':
      'Calm has no team-chat-toggle in the header; Group chat is a More tile on the phone',
  },
  'terminal.phone.spec.ts': {
    "an agent's More sheet opens a terminal alone on the whole screen, with the keys and a switcher":
      'the Calm terminal bar names the terminal differently in its switcher',
  },
  'text-pad.phone.spec.ts': {
    'the pad fills the drawer under the sections, saves itself and is there after a reload':
      'Calm phone Pad lives under More, not in a drawer under the sections',
    'with the keyboard open the pad stays in view and the sections scroll':
      'Calm phone Pad lives under More, not in a drawer under the sections',
  },
  'typing-room.phone.spec.ts': {
    'a terminal tile opened on a phone gives xterm the room while the keyboard is up':
      'expects the classic phone status bar; Calm phones have the tab bar instead',
    'the terminal page gives xterm the room while the keyboard is up':
      'expects the classic phone status bar; Calm phones have the tab bar instead',
    'typing on a phone hands the transcript and reply box the room, then gives it back':
      'Calm phone has no standing status bar while not typing; the sky strip is the equivalent',
  },
  'weather.phone.spec.ts': {
    'on a phone the Weather mod draws the band, sets it up, and turns off and on again':
      'Calm sky always draws the day without the Weather mod; only the weather layer goes',
  },
  'workspace-notifications.phone.spec.ts': {
    'a phone hears only about its open workspace until the setting is off':
      'Calm switcher count element holds its description text too; read the visible number only',
  },
}
