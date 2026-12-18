import { TEST_JUDGE_OFF } from '../config.js'
import { oneShotPlan } from '../launch-plan.js'
import { maintenanceLauncher } from '../launcher.js'
import { oneShotFor } from '../runtimes/capabilities.js'
import { runOneShot } from '../runtimes/one-shot.js'
import { bareWorkDir } from '../sandbox-prepare.js'
import { JUDGE_MODEL, JUDGE_TIMEOUT_MS, type JudgeModel } from './judge-model.js'

/**
 * The judge on Claude Code's one-shot: no tools, no settings, nothing kept, in a bare sandbox of
 * the agent's that holds none of its folders.
 */
export const oneShotJudge: JudgeModel = async (task, request, signal) => {
  if (TEST_JUDGE_OFF) {
    throw new Error('The judge is off in this test run')
  }
  const plan = await oneShotPlan(task, 'claude')
  const launcher = plan === null ? null : await maintenanceLauncher(task, { writable: [], bare: true }, plan)
  if (launcher === null) {
    throw new Error("Seti's sandbox, where the judge runs, is off")
  }
  const result = await runOneShot(
    oneShotFor('claude'),
    {
      model: JUDGE_MODEL,
      system: request.system,
      prompt: request.prompt,
      cwd: bareWorkDir(task),
      program: null,
      maxOutputTokens: 4000,
      budgetUsd: 0.05,
    },
    launcher,
    { timeoutMs: JUDGE_TIMEOUT_MS, signal },
  )
  return result.text
}
