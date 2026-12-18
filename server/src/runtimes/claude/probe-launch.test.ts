import fs from 'node:fs'
import path from 'node:path'
import { SANDBOX_POLICY_DEFAULT } from '@seti/shared'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { tasks } from '../../db.js'
import type * as SessionOptions from '../../session-options.js'
import { setiPlugins, taskPluginChoices } from '../../store/plugins.js'
import { sandboxPolicy } from '../../store/sandbox.js'
import { probePluginsFor } from './probe-launch.js'

/** A home of the test's own, where agents may load the plugin folders the test makes. */
const pluginHome = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodePath = await import('node:path')
  const nodeOs = await import('node:os')
  return nodeFs.realpathSync(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'seti-plugin-home-')))
})

vi.mock('../../session-options.js', async (importOriginal) => {
  const actual = await importOriginal<typeof SessionOptions>()
  return { ...actual, sandboxContext: () => ({ ...actual.sandboxContext(), home: pluginHome }) }
})

/** A plugin folder in that home that no agent works in. */
function pluginFolder(name: string): string {
  const dir = path.join(pluginHome, '.plugins', name)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

const local = (dir: string) => ({ type: 'local', path: dir })
const sharedDir = pluginFolder('shared')
const optInDir = pluginFolder('opt-in')

describe('the plugins a directory probe loads', () => {
  beforeAll(async () => {
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    const shared = await setiPlugins.create({ name: 'shared', path: sharedDir, version: null, description: '' })
    const optIn = await setiPlugins.create({ name: 'opt-in', path: optInDir, version: null, description: '' })
    await setiPlugins.setEnabled(optIn.id, false)
    for (const [id, sandbox] of [
      ['on-host', false],
      ['boxed', true],
    ] as const) {
      await tasks.insert({ id, title: id, repo_id: null, cwd: '/work/mur', worktree: false, pr_urls: [], sandbox })
    }
    await tasks.insert({ id: 'alone', title: 'alone', repo_id: null, cwd: '/work/alone', worktree: false, pr_urls: [] })
    await taskPluginChoices.setOne('boxed', optIn.id, true)
    await taskPluginChoices.setOne('alone', shared.id, false)
  })

  it("loads the agent's own choices in its directory, the sandboxed agent's when two share it", async () => {
    expect(await probePluginsFor('/work/mur')).toEqual([local(optInDir), local(sharedDir)])
    expect(await probePluginsFor('/work/alone')).toEqual([])
  })

  it('loads what a new task gets in a directory no agent works in', async () => {
    expect(await probePluginsFor('/work/nobody')).toEqual([local(sharedDir)])
  })
})
