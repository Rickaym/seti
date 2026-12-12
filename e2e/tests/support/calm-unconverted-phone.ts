import type { Pins } from './layout-pins.js'

/** Phone tests still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_PHONE: Pins = {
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
