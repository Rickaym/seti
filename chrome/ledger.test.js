import assert from 'node:assert/strict'
import test from 'node:test'
import { sample, prepare, acknowledge } from './meet/ledger.js'

const row = (text) => [{ id: '1', speaker: 'Nia', text }]
test('only final speech since the last checkpoint, excluding paused speech', () => {
  const s = { lines: [] }
  sample(s, row('old'), true)
  sample(s, row('old hi'))
  sample(s, row('old hello'))
  const id = prepare(s).queue[0].id
  assert.equal(prepare(s).queue[0].id, id)
  assert.match(prepare(s).queue[0].text, /Nia: hello$/)
  acknowledge(s)
  assert.equal(prepare(s), null)
  sample(s, row('old hello private'), true)
  sample(s, row('old hello private bye'))
  assert.match(prepare(s).queue[0].text, /Nia: bye$/)
})
test('multilingual long speech survives bounded deliveries and in-flight edits', () => {
  const s = { lines: [] }
  const speech = '\u{1f30d}'.repeat(2200)
  sample(s, row(speech))
  const { queue } = prepare(s)
  assert.ok(queue.every((x) => x.text.length <= 2000))
  assert.ok(
    queue
      .map((x) => x.text)
      .join('')
      .endsWith(speech),
  )
  sample(s, row(`${speech} next`))
  while (s.pending) {
    acknowledge(s)
  }
  assert.match(prepare(s).queue[0].text, /Nia: next$/)
})
