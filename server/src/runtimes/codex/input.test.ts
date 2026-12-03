import { describe, expect, it } from 'vitest'
import { codexInput } from './input.js'

const content = { text: 'look', images: [{ mime: 'image/png' as const, data: 'AAAA' }] }

describe('an input to Codex', () => {
  it('carries its images to a model that reads them', () => {
    expect(codexInput(content, true)).toEqual([
      { type: 'text', text: 'look', text_elements: [] },
      { type: 'image', url: 'data:image/png;base64,AAAA' },
    ])
  })

  it('leaves images out for a model that reads none, with a line saying so', () => {
    expect(codexInput(content, false)).toEqual([
      {
        type: 'text',
        text: "look\n\n[1 image left out: this agent's model reads no images]",
        text_elements: [],
      },
    ])
    expect(codexInput({ text: 'plain', images: [] }, false)).toEqual([
      { type: 'text', text: 'plain', text_elements: [] },
    ])
  })
})
