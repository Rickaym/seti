# Changelog

## 1.2.2

With the Calm layout on, your questions are bubbles at the right as in the chat, asides are rounded
cards, and New chat and Aside read in sentence case.

## 1.2.1

Its routes name the commands the EA runs for the same thing: Ask aside for a question and Clear
asides for deleting them. Needs mod API 1.25.

## 1.2.0

Ask aside, /btw and the side chat dock show only on agents whose runtime can fork its conversation
for a side chat, and Seti refuses Ask aside for any other agent. Needs mod API 1.24.

## 1.1.0

Answers stay as asides. Seti stores each answered question with who asked it, and the mod draws it
inline in the agent's transcript at the time it was asked. The dock lists the agent's asides and
follows up the newest chat after a reload or a restart, with New chat to start another; the
eight-question limit and the forgetting after 30 idle minutes are gone. Delete removes one aside
and Clear removes them all. The EA gets `asides` and `clear`. Needs mod API 1.21.

## 1.0.0

The first version, bundled with Seti. The side chat moved out of Seti's core into this mod.
