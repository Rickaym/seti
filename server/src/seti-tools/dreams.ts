import { z } from 'zod'
import { nightLine } from '../dreams/brief.js'
import { dreamLog } from '../dreams/log.js'
import { setTaskDreaming } from '../dreams/settings.js'
import { dreamNights, dreamOptOuts, dreamSettings, nightRuns } from '../store/dream-nights.js'
import { dreamCleanups } from '../store/dream-proposals.js'
import { dreamTidies } from '../store/dream-tidies.js'
import { dreamRuns } from '../store/dreams.js'
import { liveTask, taskRef } from './refs.js'
import { done, notSelf, setiTool } from './tool.js'

const SHOWN = 5

/** Dreaming's settings and how the last night went; changing them is the user's. */
async function overview() {
  const [settings, night, off] = await Promise.all([dreamSettings.get(), dreamNights.latest(), dreamOptOuts.get()])
  return {
    last_30_days: (await dreamLog(30)).totals,
    settings,
    last_night:
      night === undefined
        ? null
        : {
            night: night.night,
            line: nightLine(await nightRuns.of(night.night), await dreamCleanups.freedOn(night.night)),
          },
    switched_out: { tasks: [...off.tasks], workspaces: [...off.workspaces] },
  }
}

const dreams = setiTool({
  name: 'dreams',
  description:
    "Dreams: sandboxed sessions that tidy an agent's memory, its unused channel subscriptions and, when that is on, its workspace, each change undoable or restorable. Without task, Dreaming's settings, last night, and the agents and workspaces switched out. With task, that agent's recent dreams, reports, configuration changes and workspace clean-ups; with dreaming, switch another agent in or out of nightly Dreaming.",
  input: {
    task: taskRef.optional(),
    dreaming: z.boolean().optional().describe('true to switch the agent into nightly Dreaming, false to switch it out'),
  },
  run: async ({ task: ref, dreaming }, ctx) => {
    if (ref === undefined) {
      return overview()
    }
    const task = await liveTask(ref)
    if (dreaming !== undefined) {
      notSelf(ctx, task, 'switch Dreaming for')
      await setTaskDreaming(task, dreaming)
      return done(`Switched nightly Dreaming ${dreaming ? 'on' : 'off'} for ${task.title}.`)
    }
    const off = (await dreamOptOuts.get()).tasks.has(task.id)
    const runs = (await dreamRuns.forTask(task.id, SHOWN)).map(
      ({ id, night, state, reason, memory_changes, cost_usd, report }) => ({
        id,
        night,
        state,
        reason,
        memory_changes,
        cost_usd,
        report,
      }),
    )
    return {
      nightly: !off,
      runs,
      cleanups: await dreamCleanups.ofTask(task.id, SHOWN * 4),
      config_changes: await dreamTidies.forTask(task.id, SHOWN),
    }
  },
})

export const DREAM_TOOLS = [dreams]
