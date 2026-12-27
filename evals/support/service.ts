import fs from 'node:fs'
import { createInterface } from 'node:readline'
import type { Service, ServiceTool } from './case.js'

/** A stdio MCP server that answers a case's scripted tools and logs every call it gets. */
const [file = '', log = ''] = process.argv.slice(2)
const MINUTE_MS = 60_000
const started = Date.now()

/** `{{-90m}}` in an answer is the time that many minutes before the run began. */
const dated = (text: string) =>
  text.replaceAll(/\{\{-(\d+)m\}\}/g, (_, minutes: string) =>
    new Date(started - Number(minutes) * MINUTE_MS).toISOString().replace(/:\d\d\.\d+Z$/, 'Z'),
  )

const service = JSON.parse(dated(fs.readFileSync(file, 'utf8'))) as Service
const counts = new Map<string, number>()

const send = (message: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

const matches = (when: Record<string, string>, args: Record<string, unknown>) =>
  Object.entries(when).every(([key, part]) =>
    JSON.stringify(args[key] ?? '')
      .toLowerCase()
      .includes(part.toLowerCase()),
  )

/** The first set of answers whose `when` fits, one per call and its last from then on. */
function answerOf(tool: ServiceTool, args: Record<string, unknown>) {
  const index = tool.answers.findIndex((each) => matches(each.when ?? {}, args))
  const found = tool.answers[index]
  if (found === undefined) {
    return { text: `No match for ${JSON.stringify(args)}`, error: true }
  }
  const key = `${tool.name}:${String(index)}`
  const count = counts.get(key) ?? 0
  counts.set(key, count + 1)
  const said = found.says[Math.min(count, found.says.length - 1)] ?? ''
  return { text: typeof said === 'string' ? said : JSON.stringify(said), error: found.error === true }
}

function call(name: string, args: Record<string, unknown>) {
  const tool = service.tools.find((each) => each.name === name)
  const answer = tool === undefined ? { text: `Unknown tool ${name}`, error: true } : answerOf(tool, args)
  fs.appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), tool: name, args, ...answer })}\n`)
  return { content: [{ type: 'text', text: answer.text }], isError: answer.error }
}

interface Request {
  id?: number | string
  method: string
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> }
}

function resultOf({ method, params }: Request): object {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: service.name, version: '1.0.0' },
        ...(service.instructions === undefined ? {} : { instructions: service.instructions }),
      }
    case 'tools/list':
      return { tools: service.tools.map((tool) => ({ ...tool, answers: undefined })) }
    case 'tools/call':
      return call(params?.name ?? '', params?.arguments ?? {})
    default:
      return {}
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line) as Request
  if (request.id !== undefined) {
    send({ id: request.id, result: resultOf(request) })
  }
})
