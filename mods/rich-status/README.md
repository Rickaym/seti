# Rich status

Shows what you are doing right now from your calendar and Spotify, as a card above the EA in the sidebar of a wide screen. A meeting in progress shows with its elapsed time, the initials of who is in it and one calendar fact; otherwise the next meeting within the hour shows with its Join button. Focus blocks and time away fit one row. The card opens your day beside it: the meeting on now, today's agenda and the call links. While something plays on Spotify, the card shows Listening with the track, the artist, a drawn music tile and a thin bar of how far in it is; a meeting on now or one starting within ten minutes still comes first. With nothing on now, within the hour or playing, there is no card.

On a phone, Today under More shows the same day as a page.

## Sources

- **Wispr Flow** reads your meetings through your own sign-in to Wispr Flow in Settings, MCP servers. Rich status asks for the day's calendar events with the first of `search_calendar_events` and `list_upcoming_meetings` that Wispr Flow marks read-only, at most every three minutes while a card or Today shows. When Wispr Flow lists neither as read-only, the source's row says so and the card stays hidden. `list_upcoming_meetings` may leave out a meeting once it starts, so a meeting it listed before it began stays on the card until its scheduled end.
- **Spotify** reads what is playing now through a sign-in Seti holds for you, with the one scope `user-read-currently-playing` and the one URL `https://api.spotify.com/v1/me/player/currently-playing`. You register your own app in Spotify's developer dashboard: turn the source on, copy the redirect URI its row shows into the app, paste the app's client ID and press Connect. Spotify does not accept `localhost`, so open Seti at `127.0.0.1` or its public address to connect. Rich status asks every 20 seconds while something plays and a card or Today shows on a visible page, every 30 seconds to two minutes while nothing plays, and waits as long as Spotify's Retry-After says. A podcast episode shows with its show, an ad or anything else shows nothing, and a track paused for two minutes leaves the card.
- **Google Calendar** arrives in a later version.

A meeting leaves the card at its end by your device's clock, even while Seti cannot be reached. When Wispr Flow stops answering, the card shows dimmed with the time of the last read that worked, and after 15 minutes without one the meetings it read are dropped.

## Settings

- **Sidebar card** shows the card above the EA on a wide screen. It starts on.
- **Wispr Flow** connects or disconnects the source. It starts off.
- **Spotify** turns the source on and shows its setup: the redirect URI, the client ID, Connect and Disconnect. It starts off. Disconnect makes Seti forget its sign-in; to end it on Spotify's side too, remove the app's access in your Spotify account.

## What it may do

Your day and your music are yours alone. Only you, signed in to Seti, read them: its routes refuse the EA and agents, and nothing about your day or what you listen to reaches their context. Event titles, names and places live in the server's memory and on your screen, never in Seti's storage, audit log or logs, and people show only as initials. Track titles and artists live only in the server's memory, the last answer at a time, and Seti forgets them as soon as you turn Spotify off or disconnect it. Seti's log of each read names the tool or path and its outcome, never what it answered. The album cover is drawn by Seti, since it loads nothing from outside. When you press I left on a meeting in progress, Seti keeps a hash of the event's id and when it ends, so the card hides it until then.

Join and Open buttons show only for https links on Google Meet, Zoom and Microsoft Teams. Any path on those hosts passes: the host is checked, the path is not.

Rich status trusts Wispr Flow's own read-only marks. Were Wispr Flow to mark a tool that writes as read-only under one of the two names Rich status calls, Seti would call it with a date window every few minutes while the card or Today shows. Sign in only to a Wispr Flow you trust to mark its tools honestly.

The mod is off until you turn it on, and only you can turn it on or change its settings.
