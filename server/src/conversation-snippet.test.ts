import { describe, expect, it } from 'vitest'
import { conversationSnippet } from './conversation-snippet.js'

const marked = ({ snippet, matches }: ReturnType<typeof conversationSnippet>) =>
  matches.map(([start, end]) => snippet.slice(start, end))

describe('a conversation snippet', () => {
  it('centres on the first matched word with the lead find keeps, and marks every word', () => {
    const text = `${'x '.repeat(100)}then the Deploy went to staging and the deploy log was clean ${'y '.repeat(100)}`
    const found = conversationSnippet(text, ['deploy', 'staging'])
    expect(found.snippet.startsWith('...')).toBe(true)
    expect(found.snippet.endsWith('...')).toBe(true)
    expect(found.snippet).toHaveLength(206)
    expect(found.snippet.indexOf('Deploy')).toBe(3 + 60)
    expect(marked(found)).toEqual(['Deploy', 'staging', 'deploy'])
  })

  it('matches whole words, and the last word also as the start of a longer one', () => {
    const found = conversationSnippet('the deployment redeploys; deploy it, and stage the staging box', [
      'deploy',
      'stag',
    ])
    expect(marked(found)).toEqual(['deploy', 'stag', 'stag'])
  })

  it('takes words with dots as one, as the index does', () => {
    expect(marked(conversationSnippet('edit server/src/app.ts and app.tsx', ['app.ts']))).toEqual(['app.ts', 'app.ts'])
  })

  it('redacts credentials before cutting, so no secret shows beyond what the transcript shows', () => {
    const token = `ghp_${'a1B2c3D4e5'.repeat(4)}`
    const found = conversationSnippet(`the deploy token is ${token} for now`, ['deploy'])
    expect(found.snippet).not.toContain(token)
    expect(found.snippet).not.toContain('a1B2c3D4e5a1B2')
    expect(marked(found)).toEqual(['deploy'])
  })

  it('redacts while the text still has its lines, then folds it onto one', () => {
    const value = 'Zt5Lw8Qe'.repeat(2)
    const found = conversationSnippet(`deploy notes\n  export API_TOKEN=${value}\nthen deploy`, ['deploy'])
    expect(found.snippet).toBe('deploy notes export API_TOKEN=[redacted] then deploy')
    expect(marked(found)).toEqual(['deploy', 'deploy'])
  })

  it('shows the opening of the message when no word is in it, as for a related hit', () => {
    const found = conversationSnippet(`Rolled back the release. ${'z '.repeat(200)}`, ['deploy'])
    expect(found.snippet.startsWith('Rolled back the release.')).toBe(true)
    expect(found.snippet.endsWith('...')).toBe(true)
    expect(found.matches).toEqual([])
  })
})
