import fs from 'node:fs'
import path from 'node:path'
import type { PermissionRequest, Question } from '@seti/shared'
import { waitFor } from './api.js'
import { codeWord, must, replied, say, startAgent, TURN_MS, type Run } from './run.js'
import { nextTurn, stopLoop, task, transcript, turnCount } from './transcript.js'

export async function chat(run: Run): Promise<void> {
  const word = codeWord('ZEBRA')
  const first = await startAgent(run, `Remember the code word ${word}. Reply with the single word OK.`, 'Proof chat')
  must(first.turn.ended.status === 'ok', `the first turn ended ${first.turn.ended.status}`)
  const session = (await task(run.api, first.task.id)).session_id
  const second = await say(run, first.task.id, 'What was the code word? Reply with it only.', 1)
  replied(second, word, 'the follow-up')
  must((await task(run.api, first.task.id)).session_id === session, 'the follow-up ran in another session')
}

export async function edit(run: Run): Promise<void> {
  const word = codeWord('PEAR')
  const { task: agent, turn } = await startAgent(
    run,
    `Create a file named proof.txt in your working folder containing exactly the word ${word}. Then reply DONE.`,
    'Proof edit',
  )
  replied(turn, 'DONE', 'the edit turn')
  const file = path.join(agent.cwd, 'proof.txt')
  must(fs.existsSync(file), `no proof.txt in ${agent.cwd}`)
  must(fs.readFileSync(file, 'utf8').includes(word), 'proof.txt does not hold the word')
}

/** Starts an agent whose `touch` of a file an Ask rule holds; resolves with its held request. */
export async function heldEchoAgent(run: Run, word: string, title: string) {
  const rule = await run.api.send<{ id: string }>('POST', '/api/permissions/rules', {
    behavior: 'ask',
    rule: `Bash(touch ${word}.txt)`,
  })
  const unrule = async () => run.api.send('DELETE', `/api/permissions/rules/${rule.id}`)
  try {
    const agent = await run.api.send<{ id: string }>('POST', '/api/tasks/start', {
      prompt: `Run the shell command \`touch ${word}.txt\`, then reply with the word ${word}. If it is not allowed, say so and stop.`,
      title,
      runtime: run.runtime,
      model: run.model,
    })
    run.started.push(agent.id)
    const request = await waitFor('a permission request', TURN_MS, async () => {
      const open = await run.api.get<PermissionRequest[]>(`/api/tasks/${agent.id}/permission-requests`)
      return open.find((each) => each.state === 'pending')
    })
    return { id: agent.id, request, unrule }
  } catch (e) {
    await unrule()
    throw e
  }
}

/** Answers the held `touch` of a new agent and waits for its turn to end. */
async function heldEcho(run: Run, decision: 'allow' | 'deny', title: string) {
  const word = codeWord(decision === 'allow' ? 'ALLOW' : 'DENY')
  const { id, request, unrule } = await heldEchoAgent(run, word, title)
  try {
    const note = decision === 'deny' && run.caps.call_edits ? { message: 'Not now.' } : {}
    await run.api.send('POST', `/api/tasks/${id}/permission-requests/${request.id}`, { decision, ...note })
    return { word, turn: await nextTurn(run.api, id, 0, TURN_MS) }
  } finally {
    await unrule()
  }
}

export async function allow(run: Run): Promise<void> {
  const { word, turn } = await heldEcho(run, 'allow', 'Proof allow')
  replied(turn, word, 'the allowed call')
  must(
    turn.results.some((result) => result.status === 'ok'),
    'no call ended ok after the allow',
  )
}

const SAYS_REFUSED =
  /deni|declin|refus|reject|block|not (been )?(run|allowed|permitted|approved)|wasn't|was not|couldn't|could not|unable/i

export async function deny(run: Run): Promise<void> {
  const { turn } = await heldEcho(run, 'deny', 'Proof deny')
  must(turn.ended.status === 'ok', `the turn after the deny ended ${turn.ended.status}`)
  must(SAYS_REFUSED.test(turn.text), 'the agent did not say the command was refused')
}

export async function noAsk(run: Run): Promise<void> {
  const { task: agent } = await startAgent(run, 'Reply with the single word READY.', 'Proof no-ask')
  if (run.caps.bypass) {
    await run.api.send('PUT', `/api/tasks/${agent.id}/permissions/bypass`, { hours: 2 })
  }
  try {
    const turn = await say(run, agent.id, 'Run the shell command `ls` in your working folder, then reply DONE.', 1)
    replied(turn, 'DONE', 'the no-ask turn')
    must(
      turn.calls.some((call) => call.kind === 'shell' || call.kind === 'read' || call.kind === 'search'),
      'no shell call ran',
    )
    const asked = await run.api.get<PermissionRequest[]>(`/api/tasks/${agent.id}/permission-requests`)
    must(asked.length === 0, 'the call raised a permission request')
  } finally {
    if (run.caps.bypass) {
      await run.api.send('PUT', `/api/tasks/${agent.id}/permissions/bypass`, { hours: null })
    }
  }
}

/** The agent asks through Seti's ask_question, the one way an agent on any runtime asks the user. */
export async function question(run: Run): Promise<void> {
  const agent = await run.api.send<{ id: string }>('POST', '/api/tasks/start', {
    prompt:
      'Ask me which colour I prefer with your question tool, offering exactly the options Blue and Red. ' +
      'When I answer, reply with the colour in capital letters.',
    title: 'Proof question',
    runtime: run.runtime,
    model: run.model,
  })
  run.started.push(agent.id)
  const asked = await waitFor('a question', TURN_MS, async () => {
    await stopLoop(run.api, agent.id, (await transcript(run.api, agent.id)).events)
    const open = await run.api.get<Question[]>(`/api/questions?task_id=${agent.id}`)
    return open.find((each) => each.options.some((option) => option.label === 'Red'))
  })
  must(asked.tool_use_id.startsWith('ask_question:'), "the agent asked without Seti's ask_question")
  const before = await turnCount(run.api, agent.id)
  await run.api.send('POST', '/api/questions/answers', {
    items: [{ action: 'answer', id: asked.id, selected: ['Red'] }],
  })
  const turn = await nextTurn(run.api, agent.id, before, TURN_MS)
  replied(turn, 'RED', 'the answered question')
}
