import fs from 'node:fs'
import path from 'node:path'
import { SETI_HOME } from './config.js'

/** Where Seti keeps the user's setup for agents' terminals; no sandbox shows it. */
export const TERMINAL_SETUP_DIR = path.join(SETI_HOME, 'terminal')

/** The folder a terminal the user opens in a sandboxed agent mounts read-only, and nothing else. */
export const TERMINAL_RC_SOURCE = path.join(TERMINAL_SETUP_DIR, 'rc')

/** Where that terminal sees the folder. */
export const TERMINAL_RC_DIR = '/run/seti-terminal'

/** The user's file, as the terminal sees it. */
const ALIASES_FILE = 'aliases.sh'

const FOLDERS_FILE = path.join(TERMINAL_SETUP_DIR, 'folders.json')

/** Where that terminal writes its tools' state, history, caches, /tmp and sockets. */
export const TERMINAL_STATE_DIR = '/run/seti-terminal-state'

const sourceAliases = `if [ -r ${TERMINAL_RC_DIR}/${ALIASES_FILE} ]; then . ${TERMINAL_RC_DIR}/${ALIASES_FILE}; fi`

/** Sockets such as tmux's and nvim's go to the terminal's own folder, out of the agent's reach. */
const runtimeDir = `export XDG_RUNTIME_DIR=${TERMINAL_STATE_DIR}/run`

/**
 * The loaders: bash's rc file reads the login profile first, zsh reads its own as a login shell,
 * and readline reads the system's settings only, never a file the agent wrote.
 */
const LOADERS: Record<string, string> = {
  bashrc: [runtimeDir, 'if [ -r /etc/profile ]; then . /etc/profile; fi', sourceAliases, ''].join('\n'),
  [path.join('zsh', '.zshrc')]: [runtimeDir, sourceAliases, ''].join('\n'),
  inputrc: ['$include /etc/inputrc', ''].join('\n'),
}

const aliasesFile = () => path.join(TERMINAL_RC_SOURCE, ALIASES_FILE)

/** Writes a file whole, so a terminal starting meanwhile reads the old text or the new. */
function writeWhole(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const draft = path.join(TERMINAL_SETUP_DIR, `.${path.basename(file)}.${String(process.pid)}`)
  fs.writeFileSync(draft, text, { mode: 0o600 })
  fs.renameSync(draft, file)
}

function readOrEmpty(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      return ''
    }
    throw e
  }
}

/** The user's aliases for agents' terminals; empty when none are set. */
export const readTerminalAliases = (): string => readOrEmpty(aliasesFile())

/** Saves the aliases and returns their size in bytes; blank text removes the file. */
export function saveTerminalAliases(text: string): number {
  if (text.trim() === '') {
    fs.rmSync(aliasesFile(), { force: true })
    return 0
  }
  writeWhole(aliasesFile(), text)
  return Buffer.byteLength(text)
}

/** The folders the user listed, absolute, in the order given; none when the list was never saved. */
export function readTerminalFolders(): string[] {
  const text = readOrEmpty(FOLDERS_FILE)
  if (text === '') {
    return []
  }
  const parsed: unknown = JSON.parse(text)
  return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []
}

/** Saves the list; an empty one removes the file. */
export function saveTerminalFolders(paths: readonly string[]): void {
  if (paths.length === 0) {
    fs.rmSync(FOLDERS_FILE, { force: true })
    return
  }
  writeWhole(FOLDERS_FILE, `${JSON.stringify(paths, null, 2)}\n`)
}

/** True once the user set anything up; until then agents' terminals start as they always did. */
export const hasTerminalSetup = (): boolean => fs.existsSync(aliasesFile()) || fs.existsSync(FOLDERS_FILE)

/** Writes the loaders where they differ from Seti's, before a terminal mounts the folder. */
export function writeLoaders(): void {
  for (const [name, text] of Object.entries(LOADERS)) {
    const file = path.join(TERMINAL_RC_SOURCE, name)
    if (readOrEmpty(file) !== text) {
      writeWhole(file, text)
    }
  }
}
