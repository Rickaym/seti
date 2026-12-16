# Changelog

## 1.8.0

The Dreams view gains Friction: each agent's top friction patterns and the fleet's, with counts,
cost and a trend over the days, each opening the transcript records that show it. Needs mod API
1.52.

## 1.7.0

The log no longer shows bytes freed or the nightly sweep's lines: the clone and root sweeps are
Storage's nightly clean now, and Storage shows what they free. Needs mod API 1.51.

## 1.6.0

The Dreams log has Clean notes: the one clean-up of phone numbers, email addresses, secrets and
credential paths in lines dreams wrote into agents' memory, with each agent's result and an Undo
per changed file. Each dream's line counts the sensitive lines Seti kept out of memory. Needs mod
API 1.50.

## 1.5.0

Dreams leaves the wide sidebar's row of tools: the command palette opens it, the phone's More page
keeps it as a tile, and the mod's page in Settings, Mods has Open Dreams. Needs mod API 1.46.

## 1.4.1

With the Calm layout on, the log's figures and rows use the type scale's sizes.

## 1.4.0

- The Dreams log draws as Seti's own pages do, through the kit's `Page`. With the Calm layout on,
  the results are rounded figures in a row and each night is a card of its agents. Needs mod API
  1.42.

## 1.3.0

- Each agent's line also says what the sweep cleared from its /tmp and the caches it pruned while
  the agent was idle.

## 1.2.0

- Each night lists, per agent, the finished clones its sweep removed or slimmed and why it kept
  the rest; the results count clones removed and slimmed.

## 1.1.0

- One platform dream log in place of a night at a time: every agent's dream or skip, its cost and
  what it changed, with Undo on each row, and 30 days of measured results and trend.
- Dream now for every agent, from the view.
- Nothing waits on you: the Wants you list is gone, since dreams tidy on their own.

## 1.0.0

- The Dreams view: what wants you, each agent's dream, and who was left out, one night at a time.
- Its sidebar entry shows once Dreaming is on or an agent has dreamt.
