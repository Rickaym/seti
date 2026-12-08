import { describe, expect, it } from 'vitest'
import { subidSlices } from './prereqs.js'

const user = { name: 'seti', id: 1000 }

describe("the subordinate id slices agents' engines map", () => {
  it('cuts every range of the user, by name or id, into slices of 65536', () => {
    const text = 'other:100000:65536\nseti:200000:1000\nseti:300000:65536\n1000:400000:131072\n'
    expect(subidSlices(text, user)).toEqual([300000, 400000, 465536])
  })

  it('finds none when the user has no range or only a small one', () => {
    expect(subidSlices('', user)).toEqual([])
    expect(subidSlices('other:100000:65536\nseti:100000:65535\nseti:x:y\n', user)).toEqual([])
  })
})
