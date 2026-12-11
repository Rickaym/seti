# Changelog

## 1.4.3

With the Calm layout on a phone, a pad's tab keeps the 44 px touch target.

## 1.4.2

With the Calm layout on, the pad's icon sits in the sidebar's row of tools and marks the open pad,
the window is rounded on the card surface, tabs are small rounded chips, the text is in the
monospace face, and the runbook palette and its tags are rounded.

## 1.4.1

The tabs, New pad and the tab menu sit in the pad's one header row: in the window's header in
place of its title on a wide screen, and as the pad's only row in the menu drawer on a phone. The
text area gets the height of the second row back. Needs mod API 1.39.

## 1.4.0

Several pads, as tabs across the top of the pad. New pad adds one; a double-click or the tab menu
renames it in place; a drag on a wide screen or the menu on a phone moves it; Close pad deletes
it, with Undo. Each browser remembers the open tab, and each pad saves on its own. The single pad
becomes the first tab with its text as it was. The EA's Read pad and Add to pad take an optional
pad name, the first pad when none is given, and Read pad names every pad. Pads are kept as the
mod's documents, up to 20 of 20,000 characters each. Needs mod API 1.36.

## 1.3.0

Ctrl+Shift+Y (Cmd+Shift+Y on a Mac) opens the runbook in place of Alt+R, which a Mac skips in a
terminal and text fields and which graphics driver overlays take on many Windows machines. The
command form marks each blank as you type and lists the names it asks for, the fill-in step marks
them too, and `\<name>` keeps a blank as typed. Needs mod API 1.31.

## 1.2.0

A runbook of commands. Alt+R, the palette or the Runbook icon in a terminal's bar opens it: type to
find a command, then Enter pastes it at the prompt of the terminal you work in without running it.
Blanks such as `<namespace>` ask for a value first, Import pad brings over the commands in your
pad, and an entry that holds a secret is flagged and kept from the EA. The EA searches the runbook
and adds what you dictate. Needs mod API 1.30.

## 1.1.0

On a wide screen the Pad icon opens the pad as a window over the page, which you drag by its header,
resize from its edges and corners, and move or resize with the arrow keys. Each device remembers
where it is and whether it is open. Needs mod API 1.27.

## 1.0.0

A text pad at the bottom of the navigation that saves itself, with read and append actions for the
EA. Needs mod API 1.26.
