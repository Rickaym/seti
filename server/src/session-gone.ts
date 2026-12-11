import type { LiveSession } from './agent-session.js'
import { CLAUDE_HOME } from './config.js'
import { nodeLink } from './node-link.js'
import type { InputReport, SessionMessage } from './runtimes/adapter.js'
import { adapterFor } from './runtimes/registry.js'
import { sessionFileMissing } from './session-files.js'
import { withoutResume, type Realised } from './session-realise.js'
import { inLane } from './task-lane.js'

/** A session's report as the session follows it. */
type Report = SessionMessage | InputReport

/** How a process of the agent starts: resuming as it was realised, or anew with a brief first. */
interface Start {
  taskId: string
  cwd: string
  resume: string | null
  realised: Realised
  resumed: () => AsyncIterable<Report>
  fresh: (realised: Realised, brief: string) => AsyncIterable<Report>
}

/** A report that shows the runtime holds the session: its start, or work in it. */
const opened = (report: Report) =>
  report.type === 'message' && (report.work || report.events.some((event) => event.type === 'session.started'))

/**
 * The reports of a process resuming a session. When the runtime says, before the session started,
 * that it no longer has the session, its reports stop there, unrecorded, and `fresh`'s follow.
 */
async function* resumedOrFresh(
  reports: AsyncIterable<Report>,
  gone: (failure: unknown) => boolean,
  fresh: () => Promise<AsyncIterable<Report>>,
): AsyncGenerator<Report> {
  let started = false
  let lost = false
  try {
    for await (const report of reports) {
      if (!started && report.type === 'message' && gone(report.raw)) {
        lost = true
        break
      }
      started ||= opened(report)
      yield report
    }
  } catch (e) {
    if (started || !gone(e)) {
      throw e
    }
    lost = true
  }
  if (lost) {
    yield* await fresh()
  }
}

/**
 * The reports of the agent's process. A session the runtime no longer has, as Seti sees before
 * the start or as the runtime says when it resumes, never fails the turn: the control plane
 * records it, and a new session in the same folders reads the brief it answers, then the
 * messages.
 */
export async function startedReports(session: LiveSession, start: Start): Promise<AsyncIterable<Report>> {
  const { taskId, resume, realised } = start
  if (resume === null) {
    return start.resumed()
  }
  const fresh = async (seen: 'before_start' | 'on_resume') => {
    session.openRuntime?.close()
    const lost = { session: resume, seen }
    const { brief } = await inLane(taskId, async () => nodeLink.ask(taskId, 'session.lost', lost))
    return start.fresh(withoutResume(realised), brief)
  }
  if (realised.runtime === 'claude' && sessionFileMissing(CLAUDE_HOME, resume, start.cwd)) {
    return fresh('before_start')
  }
  const gone = (failure: unknown) => adapterFor(realised.runtime).sessionGone(failure, resume)
  return resumedOrFresh(start.resumed(), gone, async () => fresh('on_resume'))
}
