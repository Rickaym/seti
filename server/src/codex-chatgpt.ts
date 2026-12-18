import fs from 'node:fs'
import path from 'node:path'
import { SETI_HOME } from './config.js'

/** Where the user's own ChatGPT sign-in for Codex agents lives, made with `codex login`. */
const CODEX_CHATGPT_HOME = path.join(SETI_HOME, 'codex-chatgpt')

/**
 * The user's ChatGPT sign-in file when they made one, else null. Its presence is the user's
 * choice that Codex agents run on their ChatGPT plan; the agents can read it (SBX-13).
 */
export function codexChatgptLogin(home = CODEX_CHATGPT_HOME): string | null {
  const file = path.join(home, 'auth.json')
  return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true ? file : null
}
