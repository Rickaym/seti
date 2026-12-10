import { describe, expect, it } from 'vitest'
import { mountIdOf, parseMountinfo } from './mount-of.js'

const MOUNTINFO = [
  '22 1 259:1 / / rw,relatime shared:1 - ext4 /dev/root rw',
  '30 22 259:2 / /data rw,relatime shared:2 - ext4 /dev/nvme0n1 rw',
  '31 22 259:2 /home/ubuntu /home/ubuntu rw,relatime shared:2 - ext4 /dev/nvme0n1 rw',
  '32 31 0:40 / /home/ubuntu/my\\040work rw - tmpfs tmpfs rw',
  '33 31 259:2 /home/ubuntu /home/ubuntu rw,relatime - ext4 /dev/nvme0n1 rw',
  '',
].join('\n')

describe('the mount a path lies on', () => {
  const mounts = parseMountinfo(MOUNTINFO)

  it('reads each mount point, spaces in it unescaped', () => {
    expect(mounts.map((mount) => mount.at)).toEqual([
      '/',
      '/data',
      '/home/ubuntu',
      '/home/ubuntu/my work',
      '/home/ubuntu',
    ])
  })

  it('takes the deepest mount point, the later of two at one place', () => {
    expect(mountIdOf('/home/ubuntu/work/a', mounts)).toBe('33')
    expect(mountIdOf('/home/ubuntu/my work/a', mounts)).toBe('32')
    expect(mountIdOf('/data/home/ubuntu/work', mounts)).toBe('30')
    expect(mountIdOf('/usr/bin', mounts)).toBe('22')
  })

  it('tells two bind mounts of one filesystem apart, since a rename fails between them', () => {
    expect(mountIdOf('/data/home/ubuntu/work', mounts)).not.toBe(mountIdOf('/home/ubuntu/work', mounts))
  })
})
