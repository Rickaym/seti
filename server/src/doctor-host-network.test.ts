import { randomUUID } from 'node:crypto'
import net, { type AddressInfo } from 'node:net'
import { afterAll, describe, expect, it } from 'vitest'
import { tasks } from './db.js'
import { hostNetworkChecks } from './doctor-host-network.js'
import { setHostNetwork } from './store/task-network.js'

describe('the doctor lines for Host network', () => {
  const metadata = net.createServer((socket) => socket.end())

  afterAll(() => {
    process.env.SETI_TEST_METADATA = ''
    metadata.close()
  })

  it('says nothing while no agent has Host network', async () => {
    expect(await hostNetworkChecks()).toEqual([])
  })

  it('names an answering metadata address once an agent has it, and a quiet one as fine', async () => {
    const id = randomUUID()
    await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    await setHostNetwork(id, { reason: 'non_http', note: null })
    const quiet = await hostNetworkChecks()
    expect(quiet[0]).toMatchObject({ state: 'ok', label: 'no cloud metadata address answers on this machine' })
    await new Promise<void>((resolve) => metadata.listen(0, '127.0.0.1', resolve))
    process.env.SETI_TEST_METADATA = `127.0.0.1:${String((metadata.address() as AddressInfo).port)}`
    const [cloud] = await hostNetworkChecks()
    expect(cloud).toMatchObject({ section: 'Host network', state: 'warn' })
    expect(cloud?.label).toContain("the agent on Host network can use this machine's cloud identity")
  })
})
