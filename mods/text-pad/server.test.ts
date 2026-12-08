import { describe, expect, it } from 'vitest'
import { startPad } from './pad-test-kit.js'
import { PAD_MAX, PADS_MAX } from './pad-text.js'

const user = { source: 'user', agent: null } as const
const ea = { source: 'ea', agent: null } as const
const agent = { source: 'agent', agent: 't1' } as const
type Caller = typeof user | typeof ea | typeof agent

const request = (caller: Caller, body: unknown = null, id?: string) => ({
  params: id === undefined ? {} : { id },
  query: {},
  body,
  caller,
})

type Pad = ReturnType<typeof startPad>

const list = async (pad: Pad) => ((await pad.route('GET /pads')(request(user))).body as { pads: unknown[] }).pads
const text = async (pad: Pad, id: string) => (await pad.route('GET /pads/:id')(request(user, null, id))).body
const save = async (pad: Pad, id: string, value: string) =>
  pad.route('PUT /pads/:id')(request(user, { text: value }, id))
const added = async (pad: Pad, body: unknown = {}) =>
  ((await pad.route('POST /pads')(request(user, body))).body as { pad: { id: string; name: string } }).pad

describe('moving the single pad into the first tab', () => {
  it('keeps its text untouched under the name Pad, and drops the old value', async () => {
    const pad = startPad('milk\n  eggs\n')
    expect(await list(pad)).toEqual([{ id: 'pad', name: 'Pad' }])
    expect(await text(pad, 'pad')).toEqual({ text: 'milk\n  eggs\n' })
    expect(pad.store.has('text')).toBe(false)
  })

  it('starts with one empty pad when there was none', async () => {
    const pad = startPad()
    expect(await list(pad)).toEqual([{ id: 'pad', name: 'Pad' }])
    expect(await text(pad, 'pad')).toEqual({ text: '' })
  })

  it('never overwrites a first pad a parallel read moved in already', async () => {
    const pad = startPad('first copy')
    pad.docs.set('pad/pad', { key: 'pad/pad', text: 'moved in', bytes: 8, hash: 'h0', created_at: '', updated_at: '' })
    await list(pad)
    expect(await text(pad, 'pad')).toEqual({ text: 'moved in' })
  })
})

describe('several pads', () => {
  it('saves each pad on its own', async () => {
    const pad = startPad('first')
    const second = await added(pad)
    expect(second.name).toBe('Pad 2')
    expect((await save(pad, second.id, 'second')).body).toEqual({ text: 'second' })
    await save(pad, 'pad', 'first, edited')
    expect(await text(pad, 'pad')).toEqual({ text: 'first, edited' })
    expect(await text(pad, second.id)).toEqual({ text: 'second' })
    expect((await pad.route('GET /pads/:id')(request(user, null, 'gone'))).status).toBe(404)
  })

  it('renames a pad, refusing an empty, long or taken name', async () => {
    const pad = startPad()
    const work = await added(pad, { name: 'Work' })
    const patch = pad.route('PATCH /pads/:id')
    expect((await patch(request(user, { name: ' Ideas ' }, work.id))).body).toEqual({
      pads: [
        { id: 'pad', name: 'Pad' },
        { id: work.id, name: 'Ideas' },
      ],
    })
    expect(await patch(request(user, { name: 'pad' }, work.id))).toEqual({
      status: 409,
      body: 'A pad is already called Pad',
    })
    expect((await patch(request(user, { name: '  ' }, work.id))).status).toBe(400)
    expect((await patch(request(user, { name: 'x'.repeat(41) }, work.id))).status).toBe(400)
    expect((await patch(request(user, { name: 'IDEAS' }, work.id))).status).toBeUndefined()
    expect(pad.audits).toContainEqual(['pad-changed', 'Renamed or moved a pad', { id: work.id }])
  })

  it('moves a pad to another place', async () => {
    const pad = startPad()
    const b = await added(pad, { name: 'B' })
    await added(pad, { name: 'C' })
    await pad.route('PATCH /pads/:id')(request(user, { at: 0 }, b.id))
    expect((await list(pad)).map((one) => (one as { name: string }).name)).toEqual(['B', 'Pad', 'C'])
  })

  it('deletes a pad and answers what Undo needs to bring it back where it was', async () => {
    const pad = startPad()
    const work = await added(pad, { name: 'Work' })
    await added(pad, { name: 'Later' })
    await save(pad, work.id, 'call the bank')
    const answer = await pad.route('DELETE /pads/:id')(request(user, null, work.id))
    expect((answer.body as { deleted: unknown }).deleted).toEqual({ name: 'Work', text: 'call the bank', at: 1 })
    expect(pad.docs.has(`pad/${work.id}`)).toBe(false)
    expect(pad.audits).toContainEqual(['pad-deleted', 'Deleted a pad', { id: work.id }])
    const back = await added(pad, (answer.body as { deleted: unknown }).deleted)
    expect((await list(pad)).map((one) => (one as { name: string }).name)).toEqual(['Pad', 'Work', 'Later'])
    expect(await text(pad, back.id)).toEqual({ text: 'call the bank' })
  })

  it('keeps the last pad', async () => {
    const pad = startPad()
    expect(await pad.route('DELETE /pads/:id')(request(user, null, 'pad'))).toEqual({
      status: 409,
      body: 'There is always one pad; this is the last',
    })
  })
})

describe('the limits', () => {
  it('refuses text past what a pad holds, and keeps what it had', async () => {
    const pad = startPad('kept')
    expect(await save(pad, 'pad', 'x'.repeat(PAD_MAX + 1))).toEqual({
      status: 422,
      body: 'A pad holds at most 20,000 characters',
    })
    expect(await text(pad, 'pad')).toEqual({ text: 'kept' })
    expect((await save(pad, 'pad', 'x'.repeat(PAD_MAX))).status).toBeUndefined()
    expect((await pad.route('PUT /pads/:id')(request(user, { words: 'no' }, 'pad'))).status).toBe(400)
  })

  it('refuses a pad past the most there can be', async () => {
    const pad = startPad()
    for (let n = 1; n < PADS_MAX; n += 1) {
      await added(pad)
    }
    expect(await pad.route('POST /pads')(request(user, {}))).toEqual({
      status: 422,
      body: '20 pads is the most there can be; close one to add another',
    })
  })
})

describe('who reaches the pads', () => {
  it('lets only the user change pads, the EA read them, and keeps agents out', async () => {
    const pad = startPad('mine')
    expect((await pad.route('PUT /pads/:id')(request(ea, { text: 'gone' }, 'pad'))).status).toBe(403)
    expect((await pad.route('POST /pads')(request(ea, {}))).status).toBe(403)
    expect((await pad.route('PATCH /pads/:id')(request(ea, { name: 'x' }, 'pad'))).status).toBe(403)
    expect((await pad.route('DELETE /pads/:id')(request(ea, null, 'pad'))).status).toBe(403)
    expect((await pad.route('GET /pads')(request(agent))).status).toBe(403)
    expect((await pad.route('GET /pads/:id')(request(agent, null, 'pad'))).status).toBe(403)
    expect((await pad.route('GET /pads/:id')(request(ea, null, 'pad'))).body).toEqual({ text: 'mine' })
  })
})

describe('the EA actions', () => {
  it('reads and adds to the single pad as before, audited', async () => {
    const pad = startPad('milk')
    const call = { args: { line: '  call the bank ' }, caller: ea }
    expect(await pad.command('append')(call)).toEqual({ text: 'Added the line to the pad.' })
    expect(await text(pad, 'pad')).toEqual({ text: 'milk\ncall the bank' })
    expect(pad.audits).toContainEqual(['appended', 'Added a line to a pad', { characters: 13, pad: 'pad' }])
    expect(await pad.command('read')({ args: {}, caller: ea })).toEqual({
      text: "The user's pad holds:\nmilk\ncall the bank",
    })
  })

  it('names every pad, reads the first by default and another by its name', async () => {
    const pad = startPad('milk')
    const work = await added(pad, { name: 'Work' })
    await pad.command('append')({ args: { line: 'ship it', pad: 'work' }, caller: ea })
    expect(await text(pad, work.id)).toEqual({ text: 'ship it' })
    expect(await pad.command('read')({ args: {}, caller: ea })).toEqual({
      text: "The user's pads are Pad and Work. Pad, the first, holds:\nmilk",
    })
    expect(await pad.command('read')({ args: { pad: 'Work' }, caller: ea })).toEqual({
      text: "The user's pads are Pad and Work. Work holds:\nship it",
    })
    await expect(pad.command('read')({ args: { pad: 'Ideas' }, caller: ea })).rejects.toThrow(
      'No pad is called Ideas; the pads are Pad and Work',
    )
  })

  it('says an empty pad is empty, and refuses a line that does not fit', async () => {
    const pad = startPad()
    expect(await pad.command('read')({ args: {}, caller: ea })).toEqual({ text: "The user's pad is empty." })
    await save(pad, 'pad', 'x'.repeat(PAD_MAX - 2))
    await expect(pad.command('append')({ args: { line: 'abc' }, caller: ea })).rejects.toThrow(
      'A pad holds at most 20,000 characters, so the line does not fit',
    )
    await expect(pad.command('append')({ args: { line: '   ' }, caller: ea })).rejects.toThrow('Give the line')
  })
})
