import { describe, expect, it } from 'vitest'
import type { NextMessage } from './next-message.js'
import { promptFor, registerLinkPreface } from './turn-prompt.js'

const scanned: string[] = []
registerLinkPreface(async (_task, prompt) => {
  scanned.push(prompt)
  return Promise.resolve(prompt.includes('slack') ? { text: '<slack-message>read</slack-message>', count: 1 } : null)
})

const message = (prompt: string | null, extra: Partial<NextMessage> = {}): NextMessage => ({
  prompt,
  interrupted: false,
  ...extra,
})

describe('promptFor with a link preface', () => {
  it("puts what the user's links point to before their message, which the row keeps as typed", async () => {
    const { payload, text } = await promptFor('turn-prompt-task', message('look at this slack link'), false)
    expect(text).toBe(
      '<slack-message>read</slack-message>\n\nThe message from the user follows.\n\nlook at this slack link',
    )
    expect(payload.text).toBe('look at this slack link')
    expect(payload.inputs).toBe(1)
  })

  it("scans only the user's own words: never updates, a slash command, or the EA's or an agent's", async () => {
    scanned.length = 0
    await promptFor('turn-prompt-task', message(null), false)
    await promptFor('turn-prompt-task', message('/compact slack'), false)
    await promptFor('turn-prompt-task', message('slack from the EA', { from: 'the EA' }), false)
    const { text } = await promptFor('turn-prompt-task', message('slack queued'), true)
    expect(scanned).toEqual(['slack queued'])
    expect(text).toContain('<slack-message>read</slack-message>')
  })

  it('sends the message as written when a reader fails', async () => {
    registerLinkPreface(async () => Promise.reject(new Error('down')))
    const { text } = await promptFor('turn-prompt-task', message('plain words'), false)
    expect(text).toBe('plain words')
  })
})
