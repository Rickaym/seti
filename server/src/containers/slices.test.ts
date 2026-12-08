import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SLICE_LOCKS } from '../config.js'
import { claimSlice, heldSlice, releaseSlice, sliceHolders } from './slices.js'

const host = { newuidmap: '', newgidmap: '', uids: [100000], gids: [200000] }
const agent = (id: string) => ({ id, title: `Agent ${id}` })

/** Marks slice 0 as another Seti's, held by `pid` with its real start time or a made-up one. */
function markedBy(pid: number, start: string | null) {
  const stat = fs.readFileSync(`/proc/${String(pid)}/stat`, 'utf8')
  const real = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  const lock = { pid, start: start ?? real, home: '/elsewhere/.seti', task: 'other', title: 'QA of the other Seti' }
  fs.mkdirSync(SLICE_LOCKS, { recursive: true })
  fs.writeFileSync(path.join(SLICE_LOCKS, '0.json'), JSON.stringify(lock))
}

describe("agents' id slices", () => {
  it('gives each agent a slice no other agent holds, keeps it, and frees it on release', () => {
    expect(claimSlice(host, agent('a'), ['/work/a'])).toEqual({ index: 0, uid: 100000, gid: 200000 })
    expect(() => claimSlice(host, agent('b'), [])).toThrow('Docker is in use by Agent a; this host allows 1 at a time')
    expect(sliceHolders(host, 'b')).toEqual(['Agent a'])
    expect(sliceHolders(host, 'a')).toEqual([])
    expect(claimSlice(host, agent('a'), ['/work/a2']).index).toBe(0)
    expect(heldSlice(host, 'a')?.writable).toEqual(['/work/a', '/work/a2'])
    releaseSlice(host, 'a')
    expect(claimSlice(host, agent('b'), []).index).toBe(0)
    releaseSlice(host, 'b')
  })

  it('leaves a slice that another running Seti on this host holds, and takes one whose Seti is gone', () => {
    markedBy(1, null)
    expect(() => claimSlice(host, agent('c'), [])).toThrow('Docker is in use by QA of the other Seti')
    expect(sliceHolders(host, 'c')).toEqual(['QA of the other Seti'])
    markedBy(1, 'a start time pid 1 never had')
    expect(sliceHolders(host, 'c')).toEqual([])
    expect(claimSlice(host, agent('c'), []).index).toBe(0)
    expect(JSON.parse(fs.readFileSync(path.join(SLICE_LOCKS, '0.json'), 'utf8'))).toMatchObject({
      pid: process.pid,
      task: 'c',
    })
    releaseSlice(host, 'c')
    expect(fs.existsSync(path.join(SLICE_LOCKS, '0.json'))).toBe(false)
  })
})
