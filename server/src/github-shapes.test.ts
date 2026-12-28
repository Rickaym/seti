import fs from 'node:fs'
import { claudeToolCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { writeKinds } from './egress-kinds.js'
import { writeHeadline } from './egress-write-words.js'
import { classifyGitHub } from './egress-writes.js'
import { asciiJson } from './golden/json.js'
import { isOutward } from './outward.js'
import { cliWrites } from './policy/cli-writes.js'
import { outwardCalls } from './policy/outward.js'
import { plainCommand } from './policy/plain-command.js'
import { prMentions } from './policy/pr-mentions.js'
import { createsPr, createsPrCall, endsPrCall, postsPrCommentCall } from './pr-link.js'
import { postTargets } from './pr-target.js'
import { ghLine } from './sources/gh-line.js'

const CWD = '/home/me/work/app'
const HOME = '/home/me'

/** gh lines from the server's tests, and GitHub requests over the paths they name. */
const SHAPES = z
  .object({ lines: z.array(z.string()), requests: z.array(z.tuple([z.string(), z.string(), z.string()])) })
  .parse(JSON.parse(fs.readFileSync(new URL('./github-shapes.json', import.meta.url), 'utf8')))

const json = (value: unknown) => JSON.stringify(value)

/** Each gh line reader on one line; pr-link is creates, creates call, ends and posts a comment. */
function lineReading(command: string): string {
  const call = claudeToolCall('toolu_1', 'Bash', { command })
  const pr = [createsPr(command), createsPrCall(call), endsPrCall(call), postsPrCommentCall(call)]
  return [
    `pr-link ${json(pr)}`,
    `pr-target ${json(postTargets(call))}`,
    `gh-line ${json(ghLine(command))}`,
    `cli-writes ${json(cliWrites(command))}`,
    `pr-mentions ${json(prMentions(command, CWD, HOME))}`,
    `policy/outward ${json(outwardCalls(command, CWD, HOME))}`,
    `plain ${json(plainCommand(command, { cwd: CWD, home: HOME, reads: () => false }))}`,
    `isOutward ${json(isOutward(call))}`,
  ].join(' | ')
}

/** What the proxy makes of one request: its class, and for a write its kinds and headline. */
function requestReading([host, method, path]: readonly [string, string, string]): string {
  const read = classifyGitHub(host, method, path)
  if (read.read) {
    return 'read'
  }
  return `${json(read)} | kinds ${json(writeKinds(read.write, false, read.write.danger === null ? [] : [read.write.danger]))} | ${writeHeadline(read.write)}`
}

describe('how Seti reads GitHub requests and gh lines', () => {
  it('has enough shapes to matter', () => {
    expect(SHAPES.lines.length).toBeGreaterThan(300)
    expect(SHAPES.requests.length).toBeGreaterThan(250)
  })

  it('reads gh lines as the golden file freezes it', async () => {
    const read = Object.fromEntries(SHAPES.lines.map((line) => [line, lineReading(line)]))
    await expect(asciiJson(read)).toMatchFileSnapshot('./github-shapes.lines.golden.json')
  })

  it('reads GitHub requests as the golden file freezes it', async () => {
    const read = Object.fromEntries(SHAPES.requests.map((request) => [request.join(' '), requestReading(request)]))
    await expect(asciiJson(read)).toMatchFileSnapshot('./github-shapes.requests.golden.json')
  })
})
