# Pad

A text pad at the bottom of the navigation. Type into it and Seti keeps the text on the server, so
the same pad shows on every device and survives restarts.

## How it works

- On a phone the pad sits in the menu drawer, under the sections, and takes the height they leave.
  On a wide screen the sidebar is a rail of icons, so the pad is the Pad icon above the sidebar's
  tools. It opens the pad as a window over the page. Drag its header to move it and its edges or
  corners to resize it; with the header focused, the arrow keys move it and Shift with them
  resizes it. Each device remembers where the window is and whether it is open. The icon, the
  close button or Esc inside the window closes it.
- It saves a moment after you stop typing, when it loses focus and when the page hides. There is no
  Save button.
- When a save fails, the pad says so and tries again until it works. Until then this browser keeps
  the text, and brings it back after a reload.
- When the app comes back into focus, the pad takes the server's text unless you typed something
  here that is not saved yet. Two devices typing at once keep the last save.
- It holds up to 20,000 characters of plain text.

The pad is plain text that anyone signed in to Seti can read. Keep passwords and keys out of it.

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
- Import pad reads the commands in your pad, each named by the comment or note line above it, and
  adds the ones you tick. The pad stays as it is. Export downloads the runbook as plain text.
- A runbook is not a safe. When a command looks like it holds a secret, the form says so and offers
  `<token>` in its place. Saved anyway, the entry is flagged, masked in the list until you pick it,
  and never shown to the EA or agents.

The EA finds commands with `search_runbook` and adds one you dictate with `add_to_runbook`, never
one that holds a secret. It never pastes into a terminal. Seti audits each entry added, changed or
deleted by its id, without its text.

The EA reads the pad with this mod's `read` action and adds a line with `append`, such as when you
ask it to note something down; Seti audits each line it adds, without the text. Agents get neither.
