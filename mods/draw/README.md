# Draw

Your own drawings, kept in Seti like the pad's notes, for sketching architecture beside the chat,
a terminal or the grid. A drawing belongs to you, not to an agent, until you choose to send one.

## Drawing

- Ctrl+Shift+D (Cmd+Shift+D on a Mac), Drawings in the command palette, the Drawings icon on the
  sidebar's rail or in the menu drawer, or the icon in a terminal's bar opens your drawings. On a
  wide screen they open in a window over the page, which you drag by its header and resize by its
  edges, as the pad's window; each device remembers where it sits. On a phone they fill the screen.
  The shortcut works with focus anywhere, a text field, a terminal and the canvas included.
- New drawing, in the window, the palette or on the mod's row and page in Settings, Mods, starts
  one and opens it. No agent needs to be on screen.
- The list shows each drawing's name, a small picture and when it was last edited. Its menu renames,
  duplicates and deletes it; Undo in the toast brings a deleted drawing back.
- A drawing saves itself a second after you stop drawing and when the page hides. Until a save
  lands this browser keeps it and brings it back after a reload. When another device saved the
  same drawing in the meantime, the canvas offers Reload or Keep.
- A drawing is kept up to 4 MB, pictures in it included, and all of them together up to 64 MB.
  Past that a save stops, a line on the canvas says how large the drawing is and the limit, and
  your work stays in this browser until you remove or shrink something, such as a picture.
- The canvas follows Seti's light and dark theme. Export downloads a PNG or an SVG. Mermaid to
  Excalidraw, under the canvas's more tools, turns pasted Mermaid into an editable drawing.

## Agents

Agents and the EA never see your drawings. Two buttons over a drawing share one when you choose:

- Send to agent sends a picture of it to the chat of the agent on screen, after a note you may add,
  such as what to build from it. With no agent on screen it asks which one.
- Save to agent's folder writes a copy as `docs/<name>.excalidraw` in that agent's working folder,
  for it to read or edit; Open in the toast shows it there.

An `.excalidraw` file in an agent's folder opens as a canvas in Files too, saves back to the file,
and offers Save to my drawings and Send to agent.

## What it does not do

The canvas loads nothing from outside Seti: its fonts come with Seti, and Excalidraw's live
collaboration, shareable links, library browser, AI tools and web embeds are off. Drawings made as
files before this version stay files.

Excalidraw is MIT licensed. The mod is off until you turn it on in Settings, Mods.
