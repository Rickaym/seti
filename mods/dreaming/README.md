# Dreaming

Dreams are Seti's sandboxed sessions that tidy each agent's memory, its unused subscriptions and,
when that is on, its workspace, at night. This mod adds the Dreams view: one log for the whole
platform, night by night, with every agent's dream or skip and its reason, what it cost, and what
dreams measurably did over the last 30 days: bytes freed by kind, memory size and index lines
before and after, the always-loaded index in tokens, cost per night and per GB freed. Each change
a dream made keeps its Undo on its row. Dream now, at the top, dreams every agent that may dream,
one after another. Friction lists what slowed agents down, found from Seti's own records with no
model: the fleet's patterns by how many agents hit them, and each agent's top patterns with their
cost and trend, each opening the transcript records that show it.

Dreaming itself is off until you turn it on in Settings, Lifecycle. The Dreams entry joins the
sidebar once Dreaming is on or an agent has dreamt, so an unused Dreaming takes no slot. Nothing
in Dreaming waits on you.

What a dream is told, why, and how to tune it: [docs/dreaming.md](../../docs/dreaming.md).
