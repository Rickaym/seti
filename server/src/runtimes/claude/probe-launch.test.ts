import { SANDBOX_POLICY_DEFAULT } from '@seti/shared'
import { beforeAll, describe, expect, it } from 'vitest'
import { tasks } from '../../db.js'
import { setiPlugins, taskPluginChoices } from '../../store/plugins.js'
import { sandboxPolicy } from '../../store/sandbox.js'
import { probePluginsFor } from './probe-launch.js'

const local = (path: string) => ({ type: 'local', path })

describe('the plugins a directory probe loads', () => {
  beforeAll(async () => {
    await sandboxPolicy.save(SANDBOX_POLICY_DEFAULT)
    const shared = await setiPlugins.create({ name: 'shared', path: '/plugins/shared', version: null, description: '' })
    const optIn = await setiPlugins.create({ name: 'opt-in', path: '/plugins/opt-in', version: null, description: '' })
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
    expect(await probePluginsFor('/work/mur')).toEqual([local('/plugins/opt-in'), local('/plugins/shared')])
    expect(await probePluginsFor('/work/alone')).toEqual([])
  })

  it('loads what a new task gets in a directory no agent works in', async () => {
    expect(await probePluginsFor('/work/nobody')).toEqual([local('/plugins/shared')])
  })
})
