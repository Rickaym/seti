import fs from 'node:fs'
import path from 'node:path'
import type { APIRequestContext } from '@playwright/test'
import type { Task } from '@seti/shared'
import { expect, unique } from './fixtures.js'

/** Starts a new agent, which gets a root of its own, with a file in each of its two Files roots. */
export async function startRootedAgent(request: APIRequestContext): Promise<Task & { root: string }> {
  const created = await request.post('/api/tasks', {
    data: { title: unique('Rooted'), prompt: 'Say hello', sandbox: false },
  })
  expect(created.ok()).toBe(true)
  const task = ((await created.json()) as { data: Task }).data
  const { root } = task
  if (root === null) {
    throw new Error('A new agent has no root')
  }
  fs.writeFileSync(path.join(task.cwd, 'plan.md'), '# Plan\n')
  fs.writeFileSync(path.join(root, 'files', 'report.md'), '# Report\n')
  return { ...task, root }
}
