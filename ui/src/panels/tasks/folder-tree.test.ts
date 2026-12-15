import type { TaskDisplayStatus, TaskListEntry } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import type { AgentRow } from './agent-list'
import { anyFolder, folderPaths, folderTree, parentFolder, type FolderNode } from './folder-tree'

function row(id: string, folder: string | null, status: TaskDisplayStatus = 'idle'): AgentRow {
  const task = { id, title: `Agent ${id}`, folder } as unknown as TaskListEntry
  return { task, running: 0, status }
}

const ids = (rows: readonly AgentRow[]) => rows.map((r) => r.task.id)

/** Each folder as `path count/needsYou [rows]`, its folders indented under it. */
function shape(folders: readonly FolderNode[], indent = ''): string[] {
  return folders.flatMap((node) => [
    `${indent}${node.path} ${String(node.count)}/${String(node.needsYou)} [${ids(node.rows).join(',')}]`,
    ...shape(node.folders, `${indent}  `),
  ])
}

describe('folderTree', () => {
  it('orders folders by name, runs before idle inside each, and leaves unfoldered agents last', () => {
    const others = [
      row('z-idle', 'zeta'),
      row('loose-idle', null),
      row('a-idle', 'Alpha'),
      row('a-run', 'Alpha', 'running'),
      row('loose-run', null, 'running'),
      row('n10', 'Batch 10'),
      row('n9', 'Batch 9'),
    ]
    const tree = folderTree(others, [])
    expect(shape(tree.folders)).toEqual([
      'Alpha 2/0 [a-run,a-idle]',
      'Batch 9 1/0 [n9]',
      'Batch 10 1/0 [n10]',
      'zeta 1/0 [z-idle]',
    ])
    expect(ids(tree.loose)).toEqual(['loose-run', 'loose-idle'])
  })

  it('nests second-level folders and rolls counts and Needs you up to the top', () => {
    const others = [row('top', 'Customers'), row('acme', 'Customers/Acme'), row('beta', 'Customers/Beta')]
    const needsYou = [row('acme-asks', 'Customers/Acme', 'asking'), row('loose-asks', null, 'blocked')]
    const tree = folderTree(others, needsYou)
    expect(shape(tree.folders)).toEqual([
      'Customers 4/1 [top]',
      '  Customers/Acme 2/1 [acme]',
      '  Customers/Beta 1/0 [beta]',
    ])
    expect(ids(tree.loose)).toEqual([])
  })

  it('merges folders that differ only in case, spelt as the first agent spells them', () => {
    const tree = folderTree([row('a', 'Ops/Infra'), row('b', 'OPS/infra'), row('c', 'ops')], [])
    expect(shape(tree.folders)).toEqual(['Ops 3/0 [c]', '  Ops/Infra 2/0 [a,b]'])
  })

  it('keeps a folder whose only agent needs the user, and folds a third level into the second', () => {
    const tree = folderTree([row('deep', 'A/B/C')], [row('waits', 'Only', 'asking')])
    expect(shape(tree.folders)).toEqual(['A 1/0 []', '  A/B 1/0 [deep]', 'Only 1/1 []'])
  })

  it('has no folder once no agent names it', () => {
    expect(folderTree([row('a', null)], []).folders).toEqual([])
    expect(anyFolder([row('a', null)])).toBe(false)
    expect(anyFolder([row('a', null), row('b', 'X')])).toBe(true)
  })
})

describe('folderPaths', () => {
  it('lists each folder and its parent once, ignoring case, sorted', () => {
    const tasks = [{ folder: 'Customers/Acme' }, { folder: 'customers' }, { folder: null }, { folder: 'Ops' }]
    expect(folderPaths(tasks)).toEqual(['Customers', 'Customers/Acme', 'Ops'])
  })

  it('names the folder one level up', () => {
    expect(parentFolder('Customers/Acme')).toBe('Customers')
    expect(parentFolder('Customers')).toBeNull()
  })
})
