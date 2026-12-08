import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { dockerRoots } from '../sandbox-docker.js'
import type { SandboxLayout } from '../sandbox-mounts.js'
import { planMounts, rootVolumeName } from './mounts.js'

let dir = ''

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-docker-mounts-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

const grantFor = (roots: string[], hidden: string[] = []) => ({ roots, hidden, memory_mb: null, cpu_percent: null })

describe('binds from the agent folders', () => {
  it('turns a bind through a link into a subpath of the folder volume, never a host path', () => {
    const root = path.join(dir, 'proj')
    fs.mkdirSync(root)
    fs.symlinkSync('/etc', path.join(root, 'escape'))
    const plan = planMounts('task1234', { Binds: [`${root}/escape:/x`] }, grantFor([root]))
    expect(plan.mounts).toEqual([
      {
        Type: 'volume',
        Source: rootVolumeName('task1234', root),
        Target: '/x',
        ReadOnly: true,
        VolumeOptions: { NoCopy: true, Subpath: 'escape' },
      },
    ])
    expect(plan.roots).toEqual([{ name: rootVolumeName('task1234', root), root }])
  })

  it('refuses a folder that only shares a prefix with the agent folder', () => {
    const root = path.join(dir, 'proj')
    expect(() => planMounts('t', { Binds: [`${root}2:/x`] }, grantFor([root]))).toThrow('binds come only from')
  })

  it('makes every bind read-only, whatever it asked', () => {
    const root = path.join(dir, 'proj')
    const plan = planMounts(
      't',
      { Mounts: [{ Type: 'bind', Source: root, Target: '/w', ReadOnly: false }] },
      grantFor([root]),
    )
    expect(plan.mounts[0]).toMatchObject({ ReadOnly: true, VolumeOptions: { NoCopy: true } })
  })

  it('covers hidden files and folders the bind would show and refuses a bind inside one', () => {
    const root = path.join(dir, 'proj')
    fs.mkdirSync(path.join(root, 'keys'), { recursive: true })
    fs.writeFileSync(path.join(root, '.env'), 'X=1')
    const grant = grantFor([root], [path.join(root, '.env'), path.join(root, 'keys')])
    const plan = planMounts('t', { Binds: [`${root}:/app`] }, grant)
    expect(plan.mounts.slice(1)).toEqual(
      expect.arrayContaining([
        { Type: 'bind', Source: '/dev/null', Target: '/app/.env', ReadOnly: true },
        { Type: 'tmpfs', Target: '/app/keys', TmpfsOptions: { SizeBytes: 4096 } },
      ]),
    )
    expect(() => planMounts('t', { Binds: [`${root}/keys:/k`] }, grant)).toThrow('hidden from this agent')
  })
})

describe('which folders containers may bind', () => {
  const layout = (cwd: string, dirs: string[] = []): SandboxLayout =>
    ({
      home: '/home/me',
      setiHome: '/home/me/.seti',
      claudeHome: '/home/me/.claude',
      cwd,
      dirs,
      hidden: ['/home/me/work/proj/.secrets'],
      workspace: '/home/me/.seti/workspaces/w1',
    }) as SandboxLayout

  it('takes the working folder and added folders that no other writable folder holds', () => {
    const roots = dockerRoots(layout('/home/me/work/proj', ['/data/other']), {
      writable: ['/home/me/work/proj', '/data/other', '/home/me/.cache/pnpm'],
    })
    expect(roots).toEqual(['/home/me/work/proj', '/data/other'])
  })

  it('leaves out a folder inside another writable folder, where the agent could swap it for a link', () => {
    const roots = dockerRoots(layout('/home/me/code/proj'), { writable: ['/home/me/code', '/home/me/code/proj'] })
    expect(roots).toEqual([])
  })

  it('leaves out the home folder itself and anything hidden', () => {
    expect(dockerRoots(layout('/home/me'), { writable: ['/home/me'] })).toEqual([])
    expect(dockerRoots(layout('/home/me/work/proj/.secrets'), { writable: [] })).toEqual([])
  })
})
