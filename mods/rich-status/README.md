# Rich status

Shows what you are doing right now from your calendar, as a card above the EA in the sidebar of a wide screen. A meeting in progress shows with its elapsed time, the initials of who is in it and one calendar fact; otherwise the next meeting within the hour shows with its Join button. Focus blocks and time away fit one row. The card opens your day beside it: the meeting on now, today's agenda and the call links. With nothing on now or within the hour, there is no card.

On a phone, Today under More shows the same day as a page.

## Sources

- **Wispr Flow** reads your meetings through your own sign-in to Wispr Flow in Settings, MCP servers. Rich status asks for the day's calendar events with the first of `search_calendar_events` and `list_upcoming_meetings` that Wispr Flow marks read-only, at most every three minutes while a card or Today shows. When Wispr Flow lists neither as read-only, the source's row says so and the card stays hidden. `list_upcoming_meetings` may leave out a meeting once it starts, so a meeting it listed before it began stays on the card until its scheduled end.
- **Google Calendar** arrives in a later version.

A meeting leaves the card at its end by your device's clock, even while Seti cannot be reached. When Wispr Flow stops answering, the card shows dimmed with the time of the last read that worked, and after 15 minutes without one the meetings it read are dropped.

## Settings

- **Sidebar card** shows the card above the EA on a wide screen. It starts on.
- **Wispr Flow** connects or disconnects the source. It starts off.

## What it may do

Your day is yours alone. Only you, signed in to Seti, read it: its routes refuse the EA and agents, and nothing about your day reaches their context. Event titles, names and places live in the server's memory and on your screen, never in Seti's storage, audit log or logs, and people show only as initials. Seti's log of each read names the tool and its outcome, never what it answered. When you press I left on a meeting in progress, Seti keeps a hash of the event's id and when it ends, so the card hides it until then.

Join and Open buttons show only for https links on Google Meet, Zoom and Microsoft Teams. Any path on those hosts passes: the host is checked, the path is not.

Rich status trusts Wispr Flow's own read-only marks. Were Wispr Flow to mark a tool that writes as read-only under one of the two names Rich status calls, Seti would call it with a date window every few minutes while the card or Today shows. Sign in only to a Wispr Flow you trust to mark its tools honestly.

The mod is off until you turn it on, and only you can turn it on or change its settings.
