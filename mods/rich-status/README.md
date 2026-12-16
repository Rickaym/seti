# Rich status

Shows what you are doing right now from your calendar and Spotify, as a card above the EA in the sidebar of a wide screen. The card is one row: the event's tile with who is in it as a small stack of initials on its corner, a line for the state and its time over the title, and Join at its end. A meeting in progress shows how long it has run, or when it ends once that is near; otherwise the next meeting within the hour shows with its Join button. Where Wispr Flow marks which attendee is you, or once you pick which of the names on your meetings is you on the You row of the sources page, your answer counts: a meeting you accepted or organise shows as In a meeting, one you answered maybe shows as Maybe in a meeting, one you declined is never on now or next, and one you have not answered shows quietly as On your calendar now, with Join, and never as busy. Without a mark or a pick every meeting counts as attended. The You row changes or clears the pick. Focus blocks and time away fit one row. The card opens your day beside it: the meeting on now, today's agenda and the call links. While something plays on Spotify, the card shows Listening with the track, the artist, a drawn music tile and a thin bar of how far in it is; a meeting on now or one starting within ten minutes still comes first. With nothing on now, within the hour or playing, there is no card.

On a phone, Today under More shows the same day as a page.

## Sources

- **Wispr Flow** reads your meetings through your own sign-in to Wispr Flow in Settings, MCP servers. Rich status asks for the day's calendar events with the first of `search_calendar_events` and `list_upcoming_meetings` that Wispr Flow marks read-only, at most every three minutes while a card or Today shows. When Wispr Flow lists neither as read-only, the source's row says so and the card stays hidden. `list_upcoming_meetings` may leave out a meeting once it starts, so a meeting it listed before it began stays on the card until its scheduled end.
- **Spotify** reads what is playing now through a sign-in Seti holds for you, with the one scope `user-read-currently-playing` and the one URL `https://api.spotify.com/v1/me/player/currently-playing`. It needs the client ID of a Spotify app, which can be your own or one a friend shares:
  - **Your own app:** create an app in Spotify's developer dashboard, add the redirect URI the Spotify row shows, add your Spotify account under User Management, then paste the app's client ID and press Sign in.
  - **A friend's app:** paste the client ID they share, send them the redirect URI the row shows and your Spotify account's email, and press Sign in once they have added both to their app.

  A client ID is not a secret, and Seti never needs or accepts a client secret. Spotify lets an app in development mode serve its owner and up to five other accounts listed under User Management, and its Web API needs a Premium account. If Spotify says the redirect URI is invalid, the address is not on the app yet. When a read fails, the row says the likely cause and what to do, such as adding your account under User Management.

  Spotify does not accept `localhost`, so open Seti at `127.0.0.1` or its public address to connect. Rich status asks every 20 seconds while something plays and a card or Today shows on a visible page, every 30 seconds to two minutes while nothing plays, and waits as long as Spotify's Retry-After says. A podcast episode shows with its show, an ad or anything else shows nothing, and a track paused for two minutes leaves the card.

- **Google Calendar** arrives in a later version.

A meeting leaves the card at its end by your device's clock, even while Seti cannot be reached. When Wispr Flow stops answering, the card shows dimmed with the time of the last read that worked, and after 15 minutes without one the meetings it read are dropped.

## Settings

- **Sidebar card** shows the card above the EA on a wide screen. It starts on.
- **Wispr Flow** connects or disconnects the source. It starts off.
- **Spotify** turns the source on and shows its setup under its row, as an MCP server's sign-in shows: the client ID, Sign in and the redirect URI. Disconnect sits at the row's end and asks first; the row's chevron opens How. It starts off. Disconnect makes Seti forget its sign-in; to end it on Spotify's side too, remove the app's access in your Spotify account.

## What it may do

Your day and your music are yours alone. Only you, signed in to Seti, read them: its routes refuse the EA and agents, and nothing about your day or what you listen to reaches their context. Event titles, names and places live in the server's memory and on your screen, never in Seti's storage, audit log or logs, and people show only as initials, except on the You row. Track titles and artists live only in the server's memory, the last answer at a time, and Seti forgets them as soon as you turn Spotify off or disconnect it. Seti's log of each read names the tool or path and its outcome, never what it answered. The album cover is drawn by Seti, since it loads nothing from outside. When you press I left on a meeting in progress, Seti keeps a hash of the event's id and when it ends, so the card hides it until then. The You row is the one place names show in full: up to 12 names from your meetings, cleaned and cut short, or a shortened address where the calendar gives no name, to you alone and only once you open the row. Your pick is kept only as a hash of that attendee's address, or of their name where the calendar gives no address; the audit log records that it changed, never whom it names. Turning Wispr Flow off forgets it at once, even with the mod off; turning the whole mod off keeps it until you clear it or remove the mod with its data. Where the calendar itself marks your answer, or you organise the meeting, that wins over the pick. If your address differs between calendars, the pick matches on one only, and the other calendar's meetings count as attended, as before. Where two people on one meeting share the picked name, Seti does not guess and shows it as On your calendar now.

Join and Open buttons show only for https links on Google Meet, Zoom, Microsoft Teams, Webex and Jitsi Meet (`meet.jit.si`). Any path on those hosts passes: the host is checked, the path is not. The meeting's tile shows that service's mark in the text colour, named in its tooltip; Microsoft Teams has no mark in Seti's set, so it shows a plain T. The mark is worked out in the browser from the link and is never stored or logged.

Rich status trusts Wispr Flow's own read-only marks. Were Wispr Flow to mark a tool that writes as read-only under one of the two names Rich status calls, Seti would call it with a date window every few minutes while the card or Today shows. Sign in only to a Wispr Flow you trust to mark its tools honestly.

The mod is off until you turn it on, and only you can turn it on or change its settings.
