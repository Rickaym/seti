# Changelog

## 1.4.0

Terminals no longer show alone, so a terminal tile's menu drops Open alone, and Ctrl+` no longer
adds a tile. The grid's Terminal button and an empty panel's picker add terminal tiles; Remove
from grid hands the shell to the home terminals of every agent's Terminal tab.

## 1.3.3

With the Calm layout on, the grid's bar is as tall as the agent header, and a paused panel's note and
Resume take the interface size.

## 1.3.2

With the Calm layout on, a paused or empty panel's bar is the agent header's compact row with the
agent's colour tick and no tint, the focused panel shows a firmer hairline, and the agent picker
is a rounded list.

## 1.3.1

With the Calm layout on, panels are rounded columns on the page, an empty one a dashed outline,
and the toolbar's buttons are quiet like its toggles.

## 1.3.0

A terminal panel's header carries the icons mods put in a terminal's bar, such as Runbook, and its
More menu has Find, as a terminal shown alone does. Needs mod API 1.31.

## 1.2.3

An agent opened from the palette onto a screen below scrolls into view even when its panel
renders a moment after the address changes.

## 1.2.2

Each grid command and the layout route say why the EA does not run them: they arrange the panels
one browser shows. Needs mod API 1.25.

## 1.2.1

Calm is gone: every panel shows its agent's transcript and reply box again, and the Calm toggle leaves the toolbar. List still hides the agents list beside the grid.

## 1.2.0

Calm, on by default, shows each panel's status on its own lines, its todo progress and the agent's latest message from its first line, with no transcript, reply box or message stepper. A question or a permission request shows in full above the message. Click a panel for its transcript and reply box; Esc or another panel folds it again. List hides the agents list beside the grid.

## 1.1.1

An agent opened from the palette with Enter, while not yet in the grid, now scrolls into view and takes focus the first time; focus no longer lands in another panel and scrolls the grid back to it.

## 1.1.0

Alt+Arrows no longer move focus between panels; Vim mode is the one way to move between panels by keyboard. Alt+Shift+Arrows still move the focused panel.

## 1.0.1

Only the shell in a terminal tile takes every key; the tile around it is an ordinary panel, so Vim mode's keys work on it.

## 1.0.0

The agent grid moves out of Seti's core into this mod, on by default.
