import { createHash } from 'node:crypto'
import { customEndpointName, type PermissionRequest, type RuntimeEvent, type TeamMember } from '@seti/shared'
import { waitFor } from './api.js'
import { ECHO_HEADER, ECHO_URL } from './echo.js'
import { heldEchoAgent } from './features-basic.js'
import { codeWord, must, ProofNotApplicable, replied, say, startAgent, TURN_MS, type Run } from './run.js'
import { audited, nextTurn, stopLoop, task, transcript, turnCount, type Turn } from './transcript.js'

export async function setiTool(run: Run): Promise<void> {
  const word = codeWord('TITLE')
  const { turn } = await startAgent(
    run,
    "Use Seti's get_task tool to read your own agent's title, then reply with the title.",
    `Proof ${word}`,
  )
  replied(turn, word, 'the Seti tool turn')
  must(
    turn.calls.some((call) => call.kind === 'mcp' && call.name.includes('get_task')),
    'no get_task call through Seti',
  )
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex')

/** A turn's reply and call results as one text, to look for a digest in. */
const turnText = (turn: Turn) => `${turn.text}\n${JSON.stringify(turn.results)}`

export async function connection(run: Run): Promise<void> {
  const own = digest(run.echo.value)
  const { task: agent, turn: sandbox } = await startAgent(
    run,
    'Run the shell command `printf %s "$PROOF_ECHO" | sha256sum` and reply with the line it printed.',
    'Proof connection',
  )
  must(sandbox.ended.status === 'ok', `the sandbox turn ended ${sandbox.ended.status}`)
  must(!turnText(sandbox).includes(own), 'the sandbox held the connection value')
  const fetch = `curl -s ${ECHO_URL} | grep -o '"${ECHO_HEADER}":"[^"]*"' | cut -d'"' -f4 | tr -d '\\n' | sha256sum`
  const service = await say(run, agent.id, `Run the shell command \`${fetch}\` and reply with the line it printed.`, 1)
  must(turnText(service).includes(own), 'the service never saw the connection value')
  const { raw } = await transcript(run.api, agent.id)
  must(!raw.includes(run.echo.value), 'the connection value reached the transcript')
}

const started = (events: RuntimeEvent[]) => events.some((event) => event.type === 'tool.started')

/** Starts an agent on a long command and resolves once it is mid-turn: a call started or held. */
async function busyAgent(run: Run, prompt: string, title: string): Promise<string> {
  const agent = await run.api.send<{ id: string }>('POST', '/api/tasks/start', {
    prompt,
    title,
    runtime: run.runtime,
    model: run.model,
  })
  run.started.push(agent.id)
  await waitFor('a tool call to start or be held', TURN_MS, async () => {
    const { events } = await transcript(run.api, agent.id)
    await stopLoop(run.api, agent.id, events)
    const held = await run.api.get<PermissionRequest[]>(`/api/tasks/${agent.id}/permission-requests`)
    return started(events) || held.some((each) => each.state === 'pending') ? true : null
  })
  return agent.id
}

export async function stopResume(run: Run): Promise<void> {
  const { id, unrule } = await heldEchoAgent(run, codeWord('STOP'), 'Proof stop')
  try {
    must((await task(run.api, id)).status === 'running', 'the turn ended while its call was held')
    await run.api.send('POST', `/api/tasks/${id}/stop`)
    await waitFor('the agent to stop', TURN_MS, async () =>
      (await task(run.api, id)).status === 'running' ? null : true,
    )
  } finally {
    await unrule()
  }
  must(await audited(run.api, 'task.stopped', id), 'the stop was not audited')
  const session = (await task(run.api, id)).session_id
  const turn = await say(run, id, 'Reply with the single word RESUMED.', await turnCount(run.api, id))
  replied(turn, 'RESUMED', 'the resumed turn')
  must((await task(run.api, id)).session_id === session, 'the next message started another session')
}

export async function update(run: Run): Promise<void> {
  const word = codeWord('TEAM')
  const id = await busyAgent(
    run,
    'Run the shell command `sleep 20` in the foreground. Then reply with any code word a team message gave you, or NONE.',
    'Proof update',
  )
  const members = await run.api.get<TeamMember[]>('/api/team/members')
  const member = members.find((each) => each.task_id === id)
  must(member !== undefined, 'the agent is not on the team')
  await run.api.send('POST', '/api/team/messages', { text: `The code word is ${word}.`, to: member?.handle })
  await waitFor(`a reply holding ${word}`, TURN_MS, async () => {
    const { events } = await transcript(run.api, id)
    return events.some((event) => event.type === 'message' && event.role === 'agent' && event.text.includes(word))
      ? true
      : null
  })
}

/** The runtime reports models by full id, a start may name them by alias. */
/** Whether the session runs the picked model; a custom model reports the endpoint's own id. */
export const sameModel = (reported: string | null, picked: string) =>
  customEndpointName(picked) !== null || (reported !== null && (reported.includes(picked) || picked.includes(reported)))

export async function restart(run: Run): Promise<void> {
  const word = codeWord('AGAIN')
  const { task: agent } = await startAgent(
    run,
    `Remember the code word ${word}. Reply with the single word OK.`,
    'Proof restart',
  )
  await run.api.send('POST', `/api/tasks/${agent.id}/session/restart`, {})
  const turn = await say(run, agent.id, 'What was the code word? Reply with it only.', 1)
  replied(turn, word, 'the turn after the restart')
  const restarted = await task(run.api, agent.id)
  must(sameModel(restarted.model, run.model), `the restarted session reports ${String(restarted.model)}`)
  must(await audited(run.api, 'task.session_restarted', agent.id), 'the restart was not audited')
}

export async function continueOn(run: Run): Promise<void> {
  if (run.other === null) {
    throw new ProofNotApplicable('only one runtime is set up here, so Continue on has nowhere to come from')
  }
  const word = codeWord('MOVE')
  const first = await run.api.send<{ id: string }>('POST', '/api/tasks/start', {
    prompt: `Remember the code word ${word}. Reply with the single word OK.`,
    title: 'Proof continue on',
    runtime: run.other.runtime,
    model: run.other.model,
  })
  run.started.push(first.id)
  await nextTurn(run.api, first.id, 0, TURN_MS)
  await run.api.send('POST', `/api/tasks/${first.id}/session/restart`, { runtime: run.runtime, model: run.model })
  const turn = await say(run, first.id, 'What was the code word? Reply with it only.', 1)
  replied(turn, word, 'the turn after Continue on')
  const moved = await task(run.api, first.id)
  must(moved.runtime === run.runtime && sameModel(moved.model, run.model), `the agent runs ${String(moved.model)}`)
  must(await audited(run.api, 'task.runtime_changed', first.id), 'the move was not audited')
}

export async function usage(run: Run): Promise<void> {
  const { task: agent, turn } = await startAgent(run, 'Reply with the single word OK.', 'Proof usage')
  replied(turn, 'OK', 'the usage turn')
  const recorded = await task(run.api, agent.id)
  const priced = customEndpointName(run.model) === null
  must(!priced || recorded.cost_usd > 0, 'no cost was recorded on the agent')
  const spent = turn.ended.usage
  const tokens = (spent?.input ?? 0) + (spent?.output ?? 0) + (spent?.cacheRead ?? 0)
  must(tokens > 0, 'the turn reported no tokens')
}
