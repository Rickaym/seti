import { FOLDER_DEPTH, folderKey, folderNames, type Task } from '@seti/shared'
import { byState, type AgentRow } from './agent-list'

/** A list folder as the tree shows it; it exists while an agent of the workspace names it. */
export interface FolderNode {
  /** The path as the first agent in it spells it, such as "Customers/Acme". */
  path: string
  /** Its own name, the path's last part. */
  name: string
  /** The path without case, which keys its fold. */
  key: string
  /** Agents in it and in its folders, Needs you included. */
  count: number
  /** Of those, the ones in Needs you. */
  needsYou: number
  /** Its folders, alphabetically. */
  folders: FolderNode[]
  /** Its own agents outside Needs you: running first, each part in list order. */
  rows: AgentRow[]
}

/** The list below Needs you: folders alphabetically, then the agents in none. */
export interface FolderTree {
  folders: FolderNode[]
  loose: AgentRow[]
}

const byName = (a: FolderNode, b: FolderNode) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })

function nodeIn(level: Map<string, FolderNode>, path: string, name: string): FolderNode {
  const key = folderKey(path)
  const found = level.get(key)
  if (found !== undefined) {
    return found
  }
  const node: FolderNode = { path, name, key, count: 0, needsYou: 0, folders: [], rows: [] }
  level.set(key, node)
  return node
}

/** Orders a level and its folders, running agents first within each. */
function settle(level: Map<string, FolderNode>, children: Map<FolderNode, Map<string, FolderNode>>): FolderNode[] {
  return [...level.values()].toSorted(byName).map((node) => {
    const { running, idle } = byState(node.rows)
    return {
      ...node,
      rows: [...running, ...idle],
      folders: settle(children.get(node) ?? new Map<string, FolderNode>(), children),
    }
  })
}

/**
 * The folders of the listed agents, with counts and Needs you rolled up to the top. Agents in
 * Needs you count in their folders but list only in Needs you; deeper levels fold into the last.
 */
export function folderTree(others: readonly AgentRow[], needsYou: readonly AgentRow[]): FolderTree {
  const top = new Map<string, FolderNode>()
  const children = new Map<FolderNode, Map<string, FolderNode>>()
  const loose: AgentRow[] = []
  const place = (row: AgentRow, waits: boolean) => {
    const folder = row.task.folder
    if (folder === null) {
      if (!waits) {
        loose.push(row)
      }
      return
    }
    let level = top
    let node: FolderNode | null = null
    for (const name of folderNames(folder).slice(0, FOLDER_DEPTH)) {
      node = nodeIn(level, node === null ? name : `${node.path}/${name}`, name)
      node.count += 1
      node.needsYou += waits ? 1 : 0
      level = children.get(node) ?? new Map<string, FolderNode>()
      children.set(node, level)
    }
    if (node !== null && !waits) {
      node.rows.push(row)
    }
  }
  others.forEach((row) => {
    place(row, false)
  })
  needsYou.forEach((row) => {
    place(row, true)
  })
  const { running, idle } = byState(loose)
  return { folders: settle(top, children), loose: [...running, ...idle] }
}

/** Whether any agent of the list sits in a folder, which turns the list into a tree. */
export const anyFolder = (rows: readonly AgentRow[]): boolean => rows.some((row) => row.task.folder !== null)

/** Every folder the agents name, their parents included, once each without case, sorted. */
export function folderPaths(tasks: readonly Pick<Task, 'folder'>[]): string[] {
  const paths = new Map<string, string>()
  for (const { folder } of tasks) {
    if (folder !== null) {
      const names = folderNames(folder)
      for (let depth = 1; depth <= Math.min(names.length, FOLDER_DEPTH); depth++) {
        const path = names.slice(0, depth).join('/')
        if (!paths.has(folderKey(path))) {
          paths.set(folderKey(path), path)
        }
      }
    }
  }
  return [...paths.values()].toSorted((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }))
}

/** The path one level up, such as "Customers" for "Customers/Acme"; null at the top. */
export function parentFolder(path: string): string | null {
  const names = folderNames(path)
  return names.length > 1 ? names.slice(0, -1).join('/') : null
}
