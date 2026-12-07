import { describe, expect, it } from 'vitest'
import { slackMarkdown } from './slack-markdown.js'

const B = String.fromCodePoint(0x2022)

describe('slackMarkdown', () => {
  it('runs lines one break apart together with nothing between, as the Slack client posts them', () => {
    expect(slackMarkdown('line one\nline two\nline three')).toEqual({ text: 'line oneline twoline three', joined: 2 })
  })

  it('joins bullets that are not Markdown list markers, and drops hard breaks too', () => {
    expect(slackMarkdown(`${B} a\n${B} b`)).toEqual({ text: `${B} a${B} b`, joined: 1 })
    expect(slackMarkdown('one  \ntwo\\\nthree')).toEqual({ text: 'onetwothree', joined: 2 })
  })

  it('keeps blank lines, list items, quotes, headings and code on their own lines', () => {
    const text = '# Head\nintro\n\n- a\n- b\n1. c\n> quote\n```\nx\ny\n```\nend'
    expect(slackMarkdown(text)).toEqual({ text, joined: 0 })
  })

  it('takes a lazy line into the list item above it', () => {
    expect(slackMarkdown('- a\nmore')).toEqual({ text: '- amore', joined: 1 })
  })

  it('keeps the lines of a quote, a lazy one included', () => {
    expect(slackMarkdown('> q1\nq2')).toEqual({ text: '> q1\nq2', joined: 0 })
  })

  it('keeps every line of an unclosed fence and a tilde fence', () => {
    expect(slackMarkdown('~~~\na\nb').joined).toBe(0)
    expect(slackMarkdown('```\na\nb').joined).toBe(0)
  })
})
