import { TERMINAL_NAME_MAX, type TerminalRef } from '@seti/shared'

/** This device's own terminals. */
export interface TerminalList {
  terminals: TerminalRef[]
}

/** Where a new shell opens: an agent's directory, or the home folder. */
export interface TerminalPlace {
  taskId: string | null
  name: string
}

export const HOME_PLACE: TerminalPlace = { taskId: null, name: 'Terminal' }

/** The server runs 16 terminals at most, so a list never needs more. */
const LIST_MAX = 16

export const EMPTY_LIST: TerminalList = { terminals: [] }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function parseTerminal(value: unknown): TerminalRef | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') {
    return null
  }
  const task = value.task ?? value.taskId
  return {
    id: value.id,
    name: value.name.slice(0, TERMINAL_NAME_MAX),
    task: typeof task === 'string' ? task : null,
  }
}

/**
 * The list a viewer left, or the empty one when nothing usable was stored. It also reads the
 * terminal dock this list replaced: its tabs become terminals.
 */
export function parseList(raw: string | null): TerminalList {
  let value: unknown
  try {
    value = raw === null ? null : JSON.parse(raw)
  } catch {
    return EMPTY_LIST
  }
  if (!isRecord(value)) {
    return EMPTY_LIST
  }
  const stored = Array.isArray(value.terminals) ? value.terminals : value.tabs
  const terminals = (Array.isArray(stored) ? stored : [])
    .map(parseTerminal)
    .filter((terminal): terminal is TerminalRef => terminal !== null)
    .slice(0, LIST_MAX)
  return { terminals }
}

/** `base`, or `base 2` and up when a terminal already has that name. */
export function uniqueName(terminals: readonly Pick<TerminalRef, 'name'>[], base: string): string {
  const names = new Set(terminals.map((terminal) => terminal.name))
  const given = base.trim().slice(0, TERMINAL_NAME_MAX)
  const trimmed = given === '' ? HOME_PLACE.name : given
  if (!names.has(trimmed)) {
    return trimmed
  }
  let n = 2
  while (names.has(`${trimmed} ${String(n)}`)) {
    n += 1
  }
  return `${trimmed} ${String(n)}`
}

/** True while the list has room for one more terminal. */
export const hasRoom = (list: TerminalList) => list.terminals.length < LIST_MAX

/** Adds `terminal`, or keeps the one with its id. */
export function withTerminal(list: TerminalList, terminal: TerminalRef): TerminalList {
  if (list.terminals.some((t) => t.id === terminal.id) || !hasRoom(list)) {
    return list
  }
  return { terminals: [...list.terminals, terminal] }
}

/** Drops a terminal. */
export function withoutTerminal(list: TerminalList, id: string): TerminalList {
  const terminals = list.terminals.filter((terminal) => terminal.id !== id)
  return terminals.length === list.terminals.length ? list : { terminals }
}

/** Drops the terminals of agents no longer active, whose shells the server ended with them. */
export function withAgents(list: TerminalList, active: ReadonlySet<string>): TerminalList {
  const terminals = list.terminals.filter((terminal) => terminal.task === null || active.has(terminal.task))
  return terminals.length === list.terminals.length ? list : { terminals }
}

/** Renames a terminal; a blank name keeps the old one. */
export function renamed(list: TerminalList, id: string, name: string): TerminalList {
  const next = name.trim().slice(0, TERMINAL_NAME_MAX)
  if (next === '' || !list.terminals.some((terminal) => terminal.id === id)) {
    return list
  }
  return { terminals: list.terminals.map((t) => (t.id === id ? { ...t, name: next } : t)) }
}
