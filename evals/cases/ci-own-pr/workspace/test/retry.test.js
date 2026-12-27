import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withRetries } from '../src/retry.js'

test('gives the answer once a try succeeds', async () => {
  let calls = 0
  const send = async () => {
    calls += 1
    if (calls < 3) {
      throw new Error('busy')
    }
    return 'label'
  }
  assert.equal(await withRetries(send, async () => undefined), 'label')
  assert.equal(calls, 3)
})
