import { filesLinkOfHash, type FilesLink } from '@seti/shared'
import { mayLeave } from '@/lib/leave-guard'
import { isSectionKey, LANDING_SECTION, type SectionKey } from '@/lib/sections'

export interface Route {
  section: SectionKey
  id: string | null
  /** A subtask of the task in `id`, from `#agents/<id>/sub/<tool use id>`. */
  sub: string | null
  /** What a settings page shows, from `#settings/<page>/<detail>`. */
  detail: string | null
}

const parts = (hash: string) => hash.replace(/^#\/?/, '').split('/')

export function parseHash(): Route {
  const [section = '', id = '', child = '', sub = '', ...rest] = parts(window.location.hash)
  const key = isSectionKey(section) ? section : LANDING_SECTION
  const detail = [child, sub, ...rest].filter((part) => part !== '').join('/')
  return {
    section: key,
    id: id === '' ? null : id,
    sub: child === 'sub' && sub !== '' ? sub : null,
    detail: key === 'settings' && detail !== '' ? detail : null,
  }
}

let previousHash: string | null = null
let currentHash = window.location.hash

/** The card a redirected old link points at, kept until the hash changes again. */
let card: string | null = null

/** The card the next hash change opens at, set by `openSettingsCard`. */
let nextCard: string | null = null

window.addEventListener('hashchange', () => {
  previousHash = currentHash
  currentHash = window.location.hash
  card = nextCard
  nextCard = null
})

/** The id of the card an old link to a merged page meant, such as the SSH hosts card. */
export const movedCard = () => card

/** Asks a folded settings card holding an element to open, before a link scrolls to it. */
export const REVEAL_EVENT = 'seti:reveal'

/** Opens the folded card that holds `id`, then scrolls it to the top once it is laid out. */
export function revealElement(id: string): void {
  window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: id }))
  requestAnimationFrame(() => {
    document.getElementById(id)?.scrollIntoView({ block: 'start' })
  })
}

/** Sections that became settings pages, and the page each one opens. */
const MOVED: Partial<Record<string, string>> = { capabilities: 'mcp', repos: 'agents', audit: 'audit' }

/** Where a moved settings page or part lives: its page, the prefix of a detail under it, a card. */
interface Moved {
  page: string
  under?: string
  card?: string
}

const SSH_HOSTS: Moved = { page: 'ssh', card: 'ssh-hosts' }
const SSH_KEYS: Moved = { page: 'ssh', under: 'keys', card: 'ssh-keys' }
const PHONES: Moved = { page: 'signin', card: 'phones' }
const SECRETS: Moved = { page: 'credentials', card: 'secrets' }
const CLAUDE_AGENTS: Moved = { page: 'runtimes', card: 'claude-agents' }

/** Parts of settings pages that became pages of their own, by their old `<page>/<part>` path. */
const MOVED_PARTS: Partial<Record<string, string | Moved>> = {
  'general/preferences': 'general',
  'general/notifications': 'notifications',
  'general/repos': 'agents',
  'general/about': 'about',
  'plugins/skills': 'skills',
  'plugins/subagents': CLAUDE_AGENTS,
  'signin/browsers': 'signin',
  'signin/devices': PHONES,
  'credentials/sets': 'credentials',
  'credentials/secrets': SECRETS,
  'credentials/hosts': SSH_HOSTS,
  'credentials/keys': SSH_KEYS,
}

/** Settings pages merged into another, by their old key. */
const MERGED_PAGES: Partial<Record<string, Moved>> = {
  repos: { page: 'agents' },
  'ssh-hosts': SSH_HOSTS,
  'ssh-keys': SSH_KEYS,
  'whats-new': { page: 'about', card: 'changes' },
  devices: PHONES,
  secrets: SECRETS,
  account: { page: 'runtimes', card: 'claude' },
  subagents: CLAUDE_AGENTS,
}

interface Target {
  hash: string
  card: string | null
}

function settingsTarget(moved: string | Moved, tail: string[]): Target {
  const { page, under, card: to } = typeof moved === 'string' ? { page: moved } : moved
  if (tail.length === 0) {
    return { hash: ['settings', page].join('/'), card: to ?? null }
  }
  return { hash: ['settings', page, ...(under === undefined ? [] : [under]), ...tail].join('/'), card: null }
}

/** Whose folder a terminal of this device runs in: an agent's id, or null for the home folder. */
export type TerminalAgent = (terminal: string) => string | null

/** The Terminals page and a terminal shown alone are gone: the terminal's agent, else Home. */
function terminalTarget(rest: readonly string[], agentOf: TerminalAgent): Target {
  const agent = rest[1] === undefined || rest[1] === '' ? null : agentOf(rest[1])
  return { hash: agent === null ? 'home' : `agents/${agent}`, card: null }
}

/** Where a moved settings page or part, by its `#settings/...` pieces, lives now, or null. */
function movedSettings(rest: readonly string[]): Target | null {
  const pieces = rest.filter((piece) => piece !== '')
  const [page = '', part = '', ...tail] = pieces
  const moved = MOVED_PARTS[`${page}/${part}`]
  if (moved !== undefined) {
    return settingsTarget(moved, tail)
  }
  const merged = MERGED_PAGES[page]
  return merged === undefined ? null : settingsTarget(merged, pieces.slice(1))
}

/** Where an old `#tasks`, `#prs`, `#questions`, terminal or settings hash lives now, or null. */
function movedTarget(hash: string, agentOf: TerminalAgent): Target | null {
  const [section = '', ...rest] = parts(hash)
  if (section === 'agents' && rest[0] === 'terminal') {
    return terminalTarget(rest, agentOf)
  }
  if (section === 'questions' || (section === 'agents' && rest[0] === 'questions')) {
    return { hash: 'requests', card: null }
  }
  if (section === 'tasks') {
    return { hash: ['agents', ...rest].join('/'), card: null }
  }
  if (section === 'prs') {
    return { hash: 'agents', card: null }
  }
  if (section === 'settings') {
    return movedSettings(rest)
  }
  const page = MOVED[section]
  if (page === undefined) {
    return null
  }
  const tail = section === 'audit' ? rest.filter((part) => part !== '') : []
  return { hash: ['settings', page, ...tail].join('/'), card: null }
}

/** The Files deep link the hash named before it became its agent's hash, until taken. */
let filesLink: FilesLink | null = null

/** The file or folder a followed Files deep link asked to open, handed over once. */
export function takeFilesLink(): FilesLink | null {
  const link = filesLink
  filesLink = null
  return link
}

/** Replaces an old section hash with where it lives now, leaving no history entry behind. */
export function redirectMovedHash(agentOf: TerminalAgent): void {
  const link = filesLinkOfHash(window.location.hash)
  if (link !== null) {
    window.history.replaceState(window.history.state, '', `#agents/${encodeURIComponent(link.task_id)}`)
    currentHash = window.location.hash
    filesLink = link
    return
  }
  const target = movedTarget(window.location.hash, agentOf)
  if (target !== null) {
    window.history.replaceState(window.history.state, '', `#${target.hash}`)
    currentHash = window.location.hash
    card = target.card
  }
}

const sectionOf = (hash: string): SectionKey => {
  const [section = ''] = parts(hash)
  return isSectionKey(section) ? section : LANDING_SECTION
}

const isList = (hash: string) => (parts(hash)[1] ?? '') === ''

/** Leaves a detail for its section's list: a history step back when the list led here. */
export function goUp(section: SectionKey) {
  const cameFromList = previousHash !== null && sectionOf(previousHash) === section && isList(previousHash)
  if (cameFromList && sectionOf(currentHash) === section) {
    void mayLeave().then((ok) => {
      if (ok) {
        window.history.back()
      }
    })
    return
  }
  navigate(section)
}

/** Changes the hash after any leave guard agrees; `force` skips guards after a save or delete. */
/** Opens a settings page at one of its cards, such as the Claude Code card on Runtimes. */
export function openSettingsCard(page: string, to: string): void {
  void mayLeave().then((ok) => {
    if (!ok) {
      return
    }
    if (window.location.hash === `#settings/${page}`) {
      revealElement(to)
      return
    }
    nextCard = to
    window.location.hash = `settings/${page}`
  })
}

/** Opens Settings, Runtimes, where a runtime that cannot start is fixed. */
export const openRuntimes = (): void => {
  navigate('settings', 'runtimes')
}

export function navigate(section: SectionKey, id?: string, { force = false }: { force?: boolean } = {}) {
  const hash = id === undefined ? section : `${section}/${id}`
  if (force) {
    window.location.hash = hash
    return
  }
  void mayLeave().then((ok) => {
    if (ok) {
      window.location.hash = hash
    }
  })
}
