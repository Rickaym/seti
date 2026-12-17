import type { Question, QuestionSecret } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { chosenName, nameProblem, renameable } from '@/panels/questions/secret-name'

const asked = (secret: Partial<QuestionSecret> = {}): Question => ({
  id: '00000000-0000-4000-8000-000000000002',
  group_id: 'g1',
  task_id: 't1',
  task_title: 'Builder',
  subagent_id: null,
  tool_use_id: 'ask_secret:1',
  position: 0,
  header: 'SPEECH_KEY',
  prompt: 'For the speech tests',
  kind: 'secret',
  multi: false,
  options: [],
  secret: { name: 'SPEECH_KEY', hosts: ['api.example.com'], delivery: 'secret_store', ...secret },
  server: null,
  status: 'open',
  answer: null,
  answered_by: null,
  created_at: '2026-11-10T10:00:00.000Z',
  settled_at: null,
})

describe('the name of a secret on its card', () => {
  it('may change on a first ask only', () => {
    expect(renameable(asked())).toBe(true)
    expect(renameable(asked({ reason: 'The service answers 401' }))).toBe(false)
    expect(renameable(asked({ reason: 'x', replaces: { connection: 'speech', others: 0 } }))).toBe(false)
  })

  it('is checked by the connection variable rules', () => {
    expect(nameProblem('OTHER_KEY')).toBeNull()
    expect(nameProblem('other key')).toBe('Use capitals, digits and underscores, such as ELEVENLABS_API_KEY')
    expect(nameProblem('GITHUB_TOKEN')).toBe('Seti sets that variable itself')
  })

  it('goes out only when it differs from the asked one', () => {
    const question = asked()
    expect(chosenName(question, {})).toBeUndefined()
    expect(chosenName(question, { [question.id]: 'SPEECH_KEY' })).toBeUndefined()
    expect(chosenName(question, { [question.id]: 'OTHER_KEY' })).toBe('OTHER_KEY')
  })
})
