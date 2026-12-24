import { teamPostInput, userWordsCite } from '@seti/shared'
import { z } from 'zod'
import { ensureMember, postTeamMessage } from '../team.js'
import { setiTool } from './tool.js'
import { MESSAGE_TOOL, messageTarget } from './workers.js'

/** A direct message between a lead and a worker it started, in either direction. */
export const MESSAGE_WORKER = setiTool({
  name: MESSAGE_TOOL,
  alwaysLoad: true,
  description:
    'Send a direct message to a worker you started, or to the agent that started you: it reaches only that ' +
    'agent, starting it when idle, and only you, it and the user see it. Your own questions and permission ' +
    'requests still go to the user, never to the agent that started you.',
  input: {
    text: teamPostInput.shape.text,
    to: z.string().trim().min(1).describe("The agent's id, title or @handle."),
    cite: userWordsCite.optional(),
  },
  run: async ({ text, to, cite }, ctx) => {
    const target = await messageTarget(ctx.caller, to)
    const { handle } = await ensureMember(target)
    return postTeamMessage({ kind: 'task', taskId: ctx.caller.id }, text, { to: handle, cite })
  },
})
