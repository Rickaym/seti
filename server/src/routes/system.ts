import { canaryRunInput, type SystemInfo } from '@seti/shared'
import { Hono } from 'hono'
import { backupHealth } from '../backup-health.js'
import { PERMISSION_MODE } from '../config.js'
import { diskHealth } from '../disk-watch.js'
import { doctorReport } from '../doctor-report.js'
import { githubTokenMode } from '../github-token.js'
import { ok, validJson } from '../http.js'
import { lastCanary, runLaunchCanary } from '../launch-canary.js'
import { freshMemoryRefusal, memoryFloor } from '../memory-floor.js'
import { pushHealth } from '../notifications.js'
import { hostNetworkUnavailable } from '../sandbox-landlock.js'
import { sandboxPolicy } from '../store/sandbox.js'
import type { UiShell } from '../ui-shell.js'

/**
 * Version and health for the status bar and the CLI, the launch canary, which `seti upgrade`,
 * `seti roots move` and `seti doctor` run to prove agents still start, and the doctor's report.
 */
export const systemRoutes = (shell: UiShell) =>
  new Hono()
    .get('/', async (c) => {
      await freshMemoryRefusal()
      const sandbox = {
        enabled: (await sandboxPolicy.get()).enabled,
        token_mode: await githubTokenMode(),
        host_network: await hostNetworkUnavailable(),
      }
      const info = {
        permission_mode: PERMISSION_MODE,
        sandbox,
        build: shell.build(),
        disk: diskHealth(),
        memory: memoryFloor(),
        push: await pushHealth(),
        backup: await backupHealth(),
        canary: lastCanary(),
      }
      return ok(c, info satisfies SystemInfo)
    })
    .post('/canary', validJson(canaryRunInput), async (c) => {
      const { trigger, task_ids } = c.req.valid('json')
      return ok(c, await runLaunchCanary(trigger, task_ids))
    })
    .get('/doctor', async (c) => ok(c, await doctorReport()))
    .post('/doctor', async (c) => ok(c, await doctorReport({ fresh: true })))
