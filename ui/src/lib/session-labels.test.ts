import { modelLabel } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { lastSegment, permissionLabel, plural, turnOutcome } from '@/lib/session-labels'

describe('modelLabel', () => {
  it('names the family and version of a model id', () => {
    expect(modelLabel('claude-opus-5-5')).toBe('Opus 5.5')
    expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Sonnet 4.5')
    expect(modelLabel('claude-3-5-haiku-20241022')).toBe('Haiku 3.5')
    expect(modelLabel('claude-fable')).toBe('Fable')
  })

  it('marks the million-token context and drops a provider prefix', () => {
    expect(modelLabel('claude-opus-4-6[1m]')).toBe('Opus 4.6 1M')
    expect(modelLabel('us.anthropic.claude-sonnet-4-5-20250929-v1:0')).toBe('Sonnet 4.5')
  })

  it('names a GPT or Gemini model by its version and words', () => {
    expect(modelLabel('gpt-6.3-astra')).toBe('GPT-6.3 Astra')
    expect(modelLabel('gpt-5.5')).toBe('GPT-5.5')
    expect(modelLabel('gpt-6-luna')).toBe('GPT-6 Luna')
    expect(modelLabel('gemini-4-carbon')).toBe('Gemini 4 Carbon')
    expect(modelLabel('gemini-3.8-flash')).toBe('Gemini 3.8 Flash')
  })

  it('keeps an id it cannot read', () => {
    expect(modelLabel('llama-3')).toBe('llama-3')
    expect(modelLabel('gpt-4o')).toBe('gpt-4o')
    expect(modelLabel('custom:gpt-6.3-astra')).toBe('custom:gpt-6.3-astra')
    expect(modelLabel('claude-3-5')).toBe('claude-3-5')
  })
})

describe('permissionLabel', () => {
  it('shortens the known modes and keeps an unknown one', () => {
    expect(permissionLabel('bypassPermissions')).toBe('bypass')
    expect(permissionLabel('acceptEdits')).toBe('accept edits')
    expect(permissionLabel('somethingNew')).toBe('somethingNew')
  })
})

describe('lastSegment', () => {
  it('keeps the last folder of a path', () => {
    expect(lastSegment('/home/user/work/poller-2b3364bf')).toBe('poller-2b3364bf')
    expect(lastSegment('/home/user/seti/')).toBe('seti')
    expect(lastSegment('/')).toBe('/')
  })
})

describe('turnOutcome', () => {
  it('reads a finished, interrupted or failed turn in plain words', () => {
    expect(turnOutcome({ status: 'ok' }, false)).toBe('Turn done')
    expect(turnOutcome({ status: 'error', ending: 'error' }, true)).toBe('Turn interrupted')
    expect(turnOutcome({ status: 'error', ending: 'error' }, false)).toBe('Turn failed: error during execution')
    expect(turnOutcome({ status: 'error', ending: 'turn_limit' }, false)).toBe('Turn failed: hit the step limit')
    expect(turnOutcome({ status: 'error' }, false)).toBe('Turn failed')
    expect(turnOutcome({ status: 'error', ending: 'other', error: 'error_new_kind' }, false)).toBe(
      'Turn failed: error new kind',
    )
  })
})

describe('plural', () => {
  it('counts one noun or many', () => {
    expect(plural(1, 'step')).toBe('1 step')
    expect(plural(5, 'step')).toBe('5 steps')
  })
})
