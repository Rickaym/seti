# Changelog

## 3.0.0

Drawings are `.excalidraw` files in an agent's folder again, as in 1.1.0: New drawing makes one
under `docs/` and opens it in Files beside the chat, and agents are told they can read and write
them. The drawings list and its window are gone. Drawings the list kept are not lost: Recovered
drawings, in the palette and on the mod's page while any is left, saves each one as
`docs/<name>.excalidraw` in the agent's folder you pick. Needs mod API 1.37.

## 2.0.0

Drawings are your own, kept in Seti like the pad's notes, with a list of their names, pictures and
when they were edited: rename, duplicate, and delete with Undo. Ctrl+Shift+D opens them in a window
beside the chat, terminal or grid, as the pad opens; New drawing needs no agent. Send to agent and
Save to agent's folder share one only when you choose, and agents are no longer told about
drawings. Pictures may go in a drawing, up to 4 MB a drawing. Needs mod API 1.36.

## 1.1.0

New drawing shows everywhere the palette opens and on the mod's page in Settings, Mods; with no
agent on screen it asks which agent's folder the drawing goes in. Files' New file menu offers New
drawing. Its shortcut is Ctrl+Shift+D (Cmd+Shift+D on a Mac) in place of Alt+W, and works with
focus anywhere, the chat box, a terminal and the canvas included; the palette, the shortcut guide
and the mod's row show it. Ctrl+K and Seti's other shortcuts reach Seti from the canvas, which no
longer opens its own link editor for Ctrl+K. Needs mod API 1.35.

## 1.0.0

Excalidraw drawings as `.excalidraw` files in an agent's folders. New drawing (Alt+W, Opt+W on a
Mac, or the palette) makes one under `docs/` and opens it in Files beside the chat; it saves
itself, follows the theme, fills the screen on demand and goes to the agent as a picture with its
path. Agents read and write the same files. Needs mod API 1.34.
