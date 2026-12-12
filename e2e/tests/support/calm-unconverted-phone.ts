import type { Pins } from './layout-pins.js'

/** Phone tests still written for the classic frame, with what Calm has instead. */
export const UNCONVERTED_PHONE: Pins = {
  'agent-list-archive.phone.spec.ts': {
    'on a phone Archive on every row covers none of its marks, Blobs off':
      'Calm row shows the step count only while running and lays marks out differently',
    'on a phone Archive on every row covers none of its marks, Blobs on':
      'Calm row shows the step count only while running and lays marks out differently',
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
  'channel-delivery.phone.spec.ts': {
    'each delivery choice works on a phone and decides when the agent gets the update':
      'Calm queued line has no data-waiting; read its queued and until text',
  },
  'claude-logins.phone.spec.ts': {
    'switches the Claude login from the status bar on a phone, and the logins fit the screen':
      'Calm phone keeps status items on the More page; use reachStatusItem (active login)',
  },
  'command-palette.phone.spec.ts': {
    'opens the palette as a full screen sheet with one tap on the header search':
      'Calm phone has no header search; Search sits at the top of More',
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
