# Relay adapter

A third-party mod that registers a messaging adapter for a made-up Relay service at
relay.example.com. Its reading names the room and the text of each send, except in the
announcements room, where it names a recipient the call does not hold, so Seti's tests can check
that such a card shows the call as written and every send still waits for the user.
