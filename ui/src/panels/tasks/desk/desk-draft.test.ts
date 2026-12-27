import { describe, expect, it } from 'vitest'
import { definitionOf, EMPTY_DRAFT, idFrom, newField, type DeskDraft } from './desk-draft'

describe('desk drafts', () => {
  it('make ids from labels, unique among the ones taken', () => {
    expect(idFrom('Start date', [])).toBe('start_date')
    expect(idFrom('Start date', ['start_date', 'start_date_2'])).toBe('start_date_3')
    expect(idFrom('2nd question?', [])).toBe('f_2nd_question')
    expect(idFrom('', ['f'])).toBe('f_2')
  })

  it('give each new field a row key of its own, also after the first took an id from its label', () => {
    const first = { ...newField([]), id: 'team', label: 'Team' }
    const second = newField([first])
    expect(second.id).toBe('field')
    expect(second.key).not.toBe(first.key)
  })

  it("turn a choice's lines into options and drop what other kinds do not take", () => {
    const draft: DeskDraft = {
      ...EMPTY_DRAFT,
      fields: [
        {
          key: 'team',
          id: 'team',
          label: 'Team',
          kind: 'choice',
          required: true,
          options: 'Platform\n\n Payments \n',
          max_length: 9,
        },
        {
          key: 'count',
          id: 'count',
          label: 'Count',
          kind: 'number',
          required: false,
          options: 'stale',
          max_length: 40,
        },
      ],
    }
    const made = definitionOf(draft)
    expect(made).toMatchObject({
      ok: true,
      definition: {
        fields: [
          { id: 'team', kind: 'choice', options: ['Platform', 'Payments'] },
          { id: 'count', kind: 'number', required: false },
        ],
      },
    })
    expect(made.ok && made.definition.fields[1]).not.toHaveProperty('max_length')
    expect(made.ok && made.definition.fields[0]).not.toHaveProperty('key')
  })

  it('names the first problem with a draft the server would refuse', () => {
    const made = definitionOf({ ...EMPTY_DRAFT, actions: [{ ...EMPTY_DRAFT.actions[0], label: '' } as never] })
    expect(made).toEqual({ ok: false, error: expect.stringContaining('actions.0.label') as unknown })
  })
})
