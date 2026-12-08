import { describe, expect, it } from 'vitest'
import { SUBID_COUNT, subidRange } from './prereqs.js'

const user = { name: 'seti', id: 1000 }

describe('the subordinate range an engine maps', () => {
  it('takes the first range of the user, by name or id, that holds 65536 ids', () => {
    expect(subidRange('other:100000:65536\nseti:200000:1000\nseti:300000:65536\n', user)).toEqual({
      start: 300000,
      count: SUBID_COUNT,
    })
    expect(subidRange('1000:400000:131072\n', user)).toEqual({ start: 400000, count: 131072 })
  })

  it('finds none when the user has no range or only a small one', () => {
    expect(subidRange('', user)).toBeNull()
    expect(subidRange('other:100000:65536\nseti:100000:65535\nseti:x:y\n', user)).toBeNull()
  })
})
