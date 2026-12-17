# Changelog

## 0.4.0

The listening card is richer: it shows the album cover, and under the title a thin bar with the time played of the whole, such as 1:07 / 3:45, which moves on each second and holds while paused; the bar glides between seconds unless you ask for less motion. Today and the panel show the cover too. The card now follows the song: Seti reads Spotify again just after a track should end, and the page asks at that same moment, so the next song shows within about two seconds instead of up to 45. Seti's server fetches the cover from Spotify's image host alone, with no token, and hands it to your page from Rich status's own route, so your browser never contacts Spotify. Needs mod API 1.56.

## 0.3.0

Pick once which of the names on your meetings is you, on the You row of the sources page, and the card follows your own answer to each meeting: accepted or organised shows as In a meeting, maybe as Maybe in a meeting, declined never shows, and no answer shows quietly as On your calendar now. Change or clear the pick from the same row; the names load only when you open it. Where the calendar itself marks your answer, or you organise the meeting, that wins over the pick, and two people sharing the picked name on one meeting leave it unknown. A meeting you accepted comes before one you answered maybe at the same time. Seti keeps only a hash of the pick and forgets it the moment Wispr Flow is turned off. Needs mod API 1.54.

## 0.2.4

The settings page is laid out like MCP servers: each source is a row with its mark, name, state (connected, needs auth, failed or disabled) and one quiet line, its switch and Disconnect at the right, and what still waits under it, such as the client ID, Sign in or the redirect URI with Copy. How is the row's detail, opened from its chevron, and Disconnect asks first. Needs mod API 1.53.

## 0.2.3

A meeting's tile shows the mark of the service its link opens: Google Meet, Zoom, Webex or Jitsi, in the text colour, with the service named in its tooltip. Microsoft Teams shows a plain T, and any other link or none keeps the video icon. Webex and Jitsi links now show Join too. Needs mod API 1.52.

## 0.2.2

The Spotify row says why a read fails and what to do, such as adding your account under User Management in your Spotify app or that Spotify's Web API needs Premium, and reads "Connected; nothing playing" when nothing plays. The row is shorter: connected, it is one line with Disconnect; not connected, the client ID, the redirect address with Copy, and Connect. How explains using your own Spotify app or a client ID a friend shares.

## 0.2.1

The card is shorter: one row with the tile, a line for the state and its time over the title, and Join at its end. Who is in a meeting shows as a small stack of initials on the tile's corner, with the list in its tooltip; the panel and Today keep their people row. Your own answer to an invitation now counts, where Wispr Flow marks which attendee is you: a meeting you declined is never on now or next, and one you have not answered shows quietly as On your calendar now, with Join. Without that mark, every meeting counts as attended, as before.

## 0.2.0

Spotify joins the sources, off until you turn it on. Its row in Settings shows the redirect URI to register in your own Spotify app, takes the app's client ID and connects; Seti holds the sign-in and reads only what is playing now. The card shows Listening with the track, the artist and a thin bar that moves on by your device's clock, under a meeting on now or one within ten minutes; the panel and Today show it beside your day. A podcast shows its show, an ad shows nothing, a pause leaves the card after two minutes, and Disconnect takes the track off at once. Needs mod API 1.49.

## 0.1.3

Wispr Flow reads work with Wispr Flow's server, which opens a session before it answers. When a read fails, the Wispr Flow row says why and what to do: add Wispr Flow in Settings, MCP servers, sign in to it, or wait while it does not answer. Wispr Flow is found by its address, whatever name you gave it.

## 0.1.2

The card's top line marks a meeting on now with a small dot, so the video icon shows once, on the tile.

## 0.1.1

The card lets go of a meeting at its end by your device's clock, even while Seti cannot be reached, and next up turns into the meeting on now when it starts. When Wispr Flow stops answering, the card shows dimmed with the time of the last good read, and its meetings drop after 15 minutes. A meeting read before it began stays on the card through its scheduled time when Wispr Flow only lists upcoming meetings. The demo calendar is no longer a setting: Seti's tests turn it on from the environment, and it replaces Wispr Flow with its row saying Demo data.

## 0.1.0

The first version, bundled with Seti: the status card above the EA, its form in the collapsed rail, your day beside it, Today on a phone, and its settings page, with your meetings read from Wispr Flow.
