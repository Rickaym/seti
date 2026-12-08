import fs from 'node:fs'
import path from 'node:path'
import { SETI_HOME } from '../config.js'
import { threadFollows } from '../store/threads.js'

/** Where Seti lists the WhatsApp chats agents follow, for the bridge on this host (THR-16). */
const WATCH_FILE = path.join(SETI_HOME, 'whatsapp', 'watched.json')

function current(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/**
 * Writes the chats agents follow and whether each takes all messages, while a WhatsApp webhook
 * has Groups or Chats on; removes the file while neither is on. Rewrites only what changed.
 */
export async function writeWatchFile(file = WATCH_FILE): Promise<void> {
  const ways = await threadFollows.ways()
  if (!ways.whatsapp_groups && !ways.whatsapp_chats) {
    fs.rmSync(file, { force: true })
    return
  }
  const chats = await threadFollows.whatsappChats(ways.whatsapp_groups, ways.whatsapp_chats)
  const body = `${JSON.stringify({ chats })}\n`
  if (current(file) === body) {
    return
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const next = `${file}.next`
  fs.writeFileSync(next, body, { mode: 0o600 })
  fs.renameSync(next, file)
}
