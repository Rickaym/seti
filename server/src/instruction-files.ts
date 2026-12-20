import fs from 'node:fs'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { CLAUDE_HOME } from './config.js'

/** Never copy file contents or follow an agent's symlink into the control plane. */
function version(file: string) {
  try {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false, bigint: true })
    return stat?.isFile() === true ? [stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':') : null
  } catch {
    return null
  }
}

/** Files a reused process can otherwise keep reading from its launch context. */
export function instructionVersions(task: Pick<Task, 'cwd' | 'runtime'>) {
  const local = (name: string) => version(path.join(task.cwd, name))
  switch (task.runtime) {
    case 'claude':
      return [
        version(path.join(CLAUDE_HOME, 'CLAUDE.md')),
        local('CLAUDE.md'),
        local('CLAUDE.local.md'),
        local('.claude/CLAUDE.md'),
      ]
    case 'codex':
      return [local('AGENTS.override.md') ?? local('AGENTS.md') ?? local('CLAUDE.md')]
    case 'gemini':
      return [local('GEMINI.md')]
  }
}
