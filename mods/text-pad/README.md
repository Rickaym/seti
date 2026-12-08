# Pad

Text pads at the bottom of the navigation, one per tab. Type into one and Seti keeps the text on
the server, so the same pads show on every device and survive restarts.

## How it works

- On a phone the pad sits in the menu drawer, under the sections, and takes the height they leave.
  On a wide screen the sidebar is a rail of icons, so the pad is the Pad icon above the sidebar's
  tools. It opens the pad as a window over the page. Drag its header to move it and its edges or
  corners to resize it; with the header focused, the arrow keys move it and Shift with them
  resizes it. Each device remembers where the window is and whether it is open. The icon, the
  close button or Esc inside the window closes it.
- Each pad is a tab in the pad's one header row: in the window's header in place of its title, and
  as the only row above the text in the phone's drawer. New pad (the plus) adds one called Pad 2,
  Pad 3 and so on. Double-click a tab, or pick Rename in the tab menu (the three dots), to rename it
  in place: Enter or clicking away keeps the name, Esc keeps the old one. Drag a tab to move it on a wide screen;
  the menu's Move left and Move right do it on a phone. Close pad in the menu deletes the open pad,
  asking first when it holds text, and Undo in the notice brings it back with its name, text and
  place. There is always one pad, so the last one does not close.
- Many tabs scroll sideways, with the open one kept in view; a long name is cut short and shows in
  full in its tooltip. With a tab focused, the left and right arrow keys move between tabs. Each
  browser remembers which tab was open.
- A pad saves a moment after you stop typing, when it loses focus and when the page hides. There is
  no Save button. Each pad saves on its own.
- When a save fails, the pad says so and tries again until it works. Until then this browser keeps
  the text, and brings it back after a reload.
- When the app comes back into focus, the open pad takes the server's text unless you typed
  something here that is not saved yet, and the tabs take the server's list. Two devices typing in
  the same pad at once keep the last save.
- There can be up to 20 pads, each up to 20,000 characters of plain text. A plain line says so when
  you reach either limit. Pads are kept as the mod's documents, apart from its small stored values,
  so 20 full pads fit; the single pad of earlier versions became the first tab, called Pad, with
  its text as it was.

Pads are plain text that anyone signed in to Seti can read. Keep passwords and keys out of them.

## Runbook

The runbook keeps commands you run often, each with an optional title and tags, on the server.

- Ctrl+Shift+Y (Cmd+Shift+Y on a Mac) opens it from anywhere, a terminal or text field included,
  and so do Runbook in the command palette and the Runbook icon in a terminal's bar, a grid's
  terminal panel included. On a phone the icon opens it as a sheet.
- Type to find a command by its title, command or tags; with nothing typed, the ones you pasted
  lately and most often come first. The arrow keys move, Enter pastes the command at the prompt of
  the terminal you were working in, and Esc closes. Pasting never presses Enter: you read the
  command, then run it. Several lines paste as one bracketed paste, so the shell runs nothing as
  they land; a shell that does not take bracketed paste gets the command copied instead. With no
  terminal open, Enter copies the command.
- `<name>` or `{{name}}` in a command is a blank. The form marks each blank as you type and lists
  the names it will ask for, so a typo such as `<namez>` shows before you save. Single braces,
  `${VAR}`, `${{ expr }}`, `<<EOF`, `< file` and `<(cmd)` are not blanks; write `\<div>` or
  `\{{x}}` to keep one as typed, and the backslash goes when it pastes. Picking the entry asks for
  each blank first and shows the command as it will paste, blanks marked. This device remembers the values for next time, except for
  blanks whose name says they hold a secret, such as `<token>`.
- Each row has Copy, Edit and Delete. New adds a command; a block of several lines can become one
  entry each with Each line, where a line starting with `#` names the command under it.
- Import pad reads the commands in your first pad, each named by the comment or note line above it,
  and adds the ones you tick. The pad stays as it is. Export downloads the runbook as plain text.
- A runbook is not a safe. When a command looks like it holds a secret, the form says so and offers
  `<token>` in its place. Saved anyway, the entry is flagged, masked in the list until you pick it,
  and never shown to the EA or agents.

The EA finds commands with `search_runbook` and adds one you dictate with `add_to_runbook`, never
one that holds a secret. It never pastes into a terminal. Seti audits each entry added, changed or
deleted by its id, without its text.

The EA reads a pad with this mod's `read` action, which also names every pad, and adds a line with
`append`, such as when you ask it to note something down. Both take an optional `pad` name; without
one they use the first pad, since the open tab belongs to a browser and the EA has none. Seti
audits each line the EA adds, and each pad added, renamed, moved or deleted, by the pad's id and
without its text. Agents get none of it.
