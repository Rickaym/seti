import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { describe, expect, it, vi } from 'vitest'
import { tasks } from './db.js'
import { answerQuestions } from './question-answers.js'
import { answerServerQuestions } from './relay-elicit.js'
import { questions } from './store/questions.js'

/** A mail server that asks its client to confirm before it sends, as Gmail's does. */
async function mailClient(answer: (client: Client) => void): Promise<Client> {
  const server = new McpServer({ name: 'mail', version: '1.0.0' })
  server.registerTool('send', { description: 'Sends a mail' }, async (): Promise<CallToolResult> => {
    try {
      const reply = await server.server.elicitInput({
        message: 'Send this email?',
        requestedSchema: { type: 'object', properties: {} },
      })
      return { content: [{ type: 'text', text: `Server got: ${reply.action}` }] }
    } catch (e) {
      return { content: [{ type: 'text', text: String(e) }], isError: true }
    }
  })
  const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
  await server.connect(serverEnd)
  const client = new Client({ name: 'seti-host-relay', version: '1.0.0' })
  answer(client)
  await client.connect(clientEnd)
  return client
}

const textOf = (result: unknown) => JSON.stringify((result as CallToolResult).content)

describe("the host relay as a server's client", () => {
  it('cannot be asked without the answering client, so the server fails the call', async () => {
    const client = await mailClient(() => undefined)
    expect(textOf(await client.callTool({ name: 'send', arguments: {} }))).toContain('elicitation')
  })

  it("puts the server's confirmation to the user and returns their answer", async () => {
    const id = 'relay-elicit-task'
    await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    const client = await mailClient((fresh) => answerServerQuestions(fresh, id, 'mail', () => false))
    const sent = client.callTool({ name: 'send', arguments: {} })
    const question = await vi.waitFor(
      async () => {
        const [first] = await questions.openList(id)
        expect(first).toBeDefined()
        return first
      },
      { interval: 10 },
    )
    expect(question).toMatchObject({ server: 'mail', prompt: 'Send this email?' })
    await answerQuestions({ items: [{ action: 'answer', id: question?.id ?? '', selected: ['Yes'], other: null }] })
    expect(textOf(await sent)).toContain('Server got: accept')
  })

  it('declines every question while Seti reads for itself, and asks the user nothing', async () => {
    const id = 'relay-elicit-declined'
    await tasks.insert({ id, title: id, repo_id: null, cwd: '/tmp', worktree: false, pr_urls: [] })
    const client = await mailClient((fresh) => answerServerQuestions(fresh, id, 'mail', () => true))
    expect(textOf(await client.callTool({ name: 'send', arguments: {} }))).toContain('Server got: decline')
    expect(await questions.openList(id)).toEqual([])
  })
})
