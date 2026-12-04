# Draw

Draw architecture diagrams beside the code. A drawing is an Excalidraw file (`.excalidraw`, the
library's JSON) in an agent's folders, so it is versioned with the repo and the agent can read and
write it.

## Drawing

- New drawing in the command palette, or Alt+W (Opt+W on a Mac), makes
  `docs/drawing-<date>-<time>.excalidraw` in the working folder of the agent you are looking at,
  or in its workspace folder when the working folder is read-only, and opens it in the agent's
  Files beside the chat. New file in Files with a name ending in `.excalidraw` makes one in the
  folder you are looking at.
- Any `.excalidraw` file opens as a canvas in Files. Source shows its JSON.
- It saves a second after you stop drawing, when the page hides and when you leave the file.
  Until a save lands this browser keeps the drawing and brings it back after a reload. When a save
  fails, a line says so and it tries again.
- When the file changes on disk, for example because the agent wrote it, the canvas shows the new
  version if you have nothing unsaved. If you do, it offers Reload (take the file) or Keep (save
  your drawing over it).
- Full screen fills the window with the canvas; the same button brings it back beside the chat.
  On a phone the canvas pans and zooms with two fingers and takes simple edits.
- Export downloads the drawing as a PNG or an SVG on the file's own background.
- The canvas follows Seti's light and dark theme. Mermaid to Excalidraw, under the canvas's more
  tools, turns pasted Mermaid into an editable drawing.

## Agents

- Send (in the file's header) sends the agent a PNG of the drawing and the path of its file, after
  a note you may add, such as what to build from it.
- While the mod is on, agents are told that drawings are `.excalidraw` JSON, usually under `docs/`,
  and that they may write elements in short form (type, position, size, a label, and the ids an
  arrow joins); the canvas completes them when the drawing opens.
- The EA gets no tool here: New drawing opens a canvas on your screen, and an agent draws by
  writing the file.

## What it does not do

The canvas loads nothing from outside Seti: its fonts come with Seti, and Excalidraw's live
collaboration, shareable links, library browser, AI tools, web embeds and pictures are off. A
drawing always lives in an agent's folders; there is no place for drawings outside them.

Excalidraw is MIT licensed. The mod is off until you turn it on in Settings, Mods.
