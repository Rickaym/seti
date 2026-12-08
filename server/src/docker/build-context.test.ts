import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { ContextReader } from './build-context.js'
import { readDockerfile } from './dockerfile.js'

/** One tar entry: a 512-byte header and its data padded to the block size. */
function entry(name: string, data: string, type = '0', link = ''): Buffer {
  const body = Buffer.from(data)
  const header = Buffer.alloc(512)
  header.write(name, 0, 100)
  header.write('0000644\0', 100)
  header.write('0001750\0', 108)
  header.write('0001750\0', 116)
  header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124)
  header.write('00000000000\0', 136)
  header.write('        ', 148)
  header.write(type, 156)
  header.write(link, 157, 100)
  header.write('ustar\0', 257)
  header.write('00', 263)
  let sum = 0
  for (const byte of header) {
    sum += byte
  }
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148)
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)])
}

const tar = (...entries: Buffer[]) => Buffer.concat([...entries, Buffer.alloc(1024)])

async function read(context: Buffer, dockerfile = 'Dockerfile', chunk = 300) {
  const reader = new ContextReader(dockerfile)
  const open: boolean[] = []
  for (let at = 0; at < context.length; at += chunk) {
    await reader.take(context.subarray(at, at + chunk))
    open.push(reader.scan.open)
  }
  await reader.finish()
  return { dockerfiles: reader.scan.dockerfiles, open }
}

describe('reading a build context', () => {
  it('finds the Dockerfile in a plain tar and closes before the end of the archive', async () => {
    const context = tar(entry('src/main.c', 'int main;'), entry('Dockerfile', 'FROM busybox:1.36\n'))
    const { dockerfiles, open } = await read(context)
    expect(dockerfiles).toEqual(['FROM busybox:1.36\n'])
    expect(open.at(-1)).toBe(false)
  })

  it('reads a gzip context as compose sends it', async () => {
    const context = zlib.gzipSync(tar(entry('Dockerfile', 'FROM alpine:3.20\nADD http://127.0.0.1:3006/x /x\n')))
    const { dockerfiles } = await read(context, 'Dockerfile', 64)
    expect(readDockerfile(dockerfiles[0] ?? '', {}).refusal).toContain('ADD http://127.0.0.1:3006/x')
  })

  it('takes a lowercase dockerfile, which the daemon falls back to, and a body that is the Dockerfile itself', async () => {
    expect((await read(tar(entry('./dockerfile', 'FROM a')))).dockerfiles).toEqual(['FROM a'])
    expect((await read(Buffer.from('FROM busybox\n'))).dockerfiles).toEqual(['FROM busybox\n'])
  })

  it('refuses a Dockerfile reached through a link and other compressions', async () => {
    const linked = tar(entry('real', 'FROM x'), entry('Dockerfile', '', '2', 'real'))
    await expect(read(linked)).rejects.toThrow('through the link dockerfile')
    await expect(read(Buffer.from('BZh91AY&SY'))).rejects.toThrow('compression')
  })
})

describe('reading a Dockerfile', () => {
  it.each([
    ['ADD https://example.com/a.tgz /a', 'ADD https://example.com/a.tgz'],
    ['ADD ${URL} /a', 'ADD ${URL}'],
    ['ADD ["git@github.com:me/x.git", "/x"]', 'git@github.com'],
    ['ONBUILD ADD http://127.0.0.1:2019/config/ /c', 'ADD http://127.0.0.1:2019/config/'],
  ])('refuses %s', (line, words) => {
    expect(readDockerfile(`FROM busybox\n${line}\n`, {}).refusal).toContain(words)
  })

  it('reads base images through global ARGs and build args, leaving out its own stages', () => {
    const text =
      'ARG NODE=20\nFROM node:${NODE} AS build\nRUN make \\\n  all\nFROM build\nFROM scratch\nCOPY --from=build /a /a\n'
    expect(readDockerfile(text, {}).bases).toEqual(['node:20'])
    expect(readDockerfile(text, { NODE: '22' }).bases).toEqual(['node:22'])
  })

  it('counts a base named like the stage it starts, and refuses a base it cannot read', () => {
    expect(readDockerfile('FROM evil:1 AS evil:1\n', {}).bases).toEqual(['evil:1'])
    expect(readDockerfile('FROM ${UNSET}\n', {}).refusal).toContain('could not read')
  })
})
