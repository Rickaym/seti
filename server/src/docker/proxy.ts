import { once } from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import type { Duplex } from 'node:stream'
import { ContextReader } from './build-context.js'
import { checkDockerfiles, checkTags, type PreparedBuild } from './build.js'
import { DockerRefusal } from './refusal.js'
import { decide, type Decision, type Policy } from './routes.js'

const JSON_MAX = 2 * 1024 * 1024
const VERSION = /^\/v\d+(?:\.\d+)?(?=\/)/

/** Splits `/v1.47/containers/json` into its version prefix and the path Seti decides on. */
function splitPath(url: string): { version: string; path: string; query: URLSearchParams } {
  const mark = url.indexOf('?')
  const pathname = mark === -1 ? url : url.slice(0, mark)
  const version = VERSION.exec(pathname)?.[0] ?? ''
  return {
    version,
    path: pathname.slice(version.length),
    query: new URLSearchParams(mark === -1 ? '' : url.slice(mark + 1)),
  }
}

const errorBody = (message: string) => JSON.stringify({ message })

function reply(res: http.ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.destroy()
    return
  }
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(errorBody(message))
}

function failure(e: unknown): { status: number; message: string } {
  if (e instanceof DockerRefusal) {
    return { status: e.status, message: e.message }
  }
  return { status: 502, message: `Seti's Docker access failed: ${e instanceof Error ? e.message : String(e)}` }
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const data = chunk as Buffer
    size += data.length
    if (size > JSON_MAX) {
      throw new DockerRefusal("Seti's Docker access does not allow a request body over 2 MB", 413)
    }
    chunks.push(data)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') {
    return {}
  }
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new DockerRefusal("Seti's Docker access could not read the request body as JSON", 400)
  }
}

const target = (version: string, path: string, query: URLSearchParams) => {
  const search = query.toString()
  return search === '' ? `${version}${path}` : `${version}${path}?${search}`
}

function headersFor(req: http.IncomingMessage, body: Buffer | null): http.OutgoingHttpHeaders {
  const headers: http.OutgoingHttpHeaders = { ...req.headers }
  if (body !== null) {
    delete headers['transfer-encoding']
    headers['content-type'] = 'application/json'
    headers['content-length'] = String(body.length)
  }
  return headers
}

function pipeAnswer(upstream: http.ClientRequest, res: http.ServerResponse): void {
  upstream.on('response', (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.headers)
    res.flushHeaders()
    answer.pipe(res)
  })
  upstream.on('error', (e) => {
    reply(res, 502, failure(e).message)
  })
  res.on('close', () => upstream.destroy())
}

interface Forward {
  socket: string
  version: string
  decision: Extract<Decision, { kind: 'forward' }>
  read: boolean
}

function forward(req: http.IncomingMessage, res: http.ServerResponse, { socket, version, decision, read }: Forward) {
  const body = decision.body === undefined ? null : Buffer.from(JSON.stringify(decision.body))
  const upstream = http.request({
    socketPath: socket,
    method: req.method,
    path: target(version, decision.path, decision.query),
    headers: headersFor(req, body),
  })
  pipeAnswer(upstream, res)
  if (body !== null) {
    upstream.end(body)
  } else if (read) {
    upstream.end()
  } else {
    req.pipe(upstream)
  }
}

interface BuildAt {
  socket: string
  version: string
  prepared: PreparedBuild
}

/**
 * Streams a classic build's context to the daemon while reading it, and holds back each chunk
 * from the end of the archive on until its Dockerfiles and base images pass, so a refused build
 * never starts.
 */
async function build(req: http.IncomingMessage, res: http.ServerResponse, at: BuildAt, policy: Policy) {
  const { prepared } = at
  await checkTags(prepared.tags, policy.taskId, policy.image)
  const reader = new ContextReader(prepared.dockerfile)
  const upstream = http.request({
    socketPath: at.socket,
    method: 'POST',
    path: target(at.version, '/build', prepared.query),
    headers: headersFor(req, null),
  })
  pipeAnswer(upstream, res)
  const held: Buffer[] = []
  const flush = async () => {
    for (const chunk of held.splice(0)) {
      if (!upstream.write(chunk)) {
        await once(upstream, 'drain')
      }
    }
  }
  const read = async (chunk: Buffer) => {
    held.push(chunk)
    await reader.take(chunk)
    if (reader.scan.open) {
      await flush()
    }
  }
  try {
    await eachChunk(req, read)
    await reader.finish()
    await checkDockerfiles(reader.scan.dockerfiles, prepared.buildArgs, policy.image)
    await flush()
    upstream.end()
  } catch (e) {
    upstream.destroy()
    const { status, message } = failure(e)
    reply(res, status, message)
  }
}

/** Runs `read` on each chunk of the body in turn; a failure stops reading but drains the rest. */
async function eachChunk(req: http.IncomingMessage, read: (chunk: Buffer) => Promise<void>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let chain = Promise.resolve()
    let failed = false
    req.on('data', (chunk: Buffer) => {
      if (failed) {
        return
      }
      req.pause()
      chain = chain
        .then(async () => read(chunk))
        .then(
          () => {
            req.resume()
          },
          (e: unknown) => {
            failed = true
            req.resume()
            reject(e instanceof Error ? e : new Error(String(e)))
          },
        )
    })
    req.on('end', () => {
      void chain.then(() => {
        resolve()
      })
    })
    req.on('error', reject)
  })
}

/** Hands an attach or exec stream to the daemon once the request passed, then pipes both ways. */
function upgrade(client: Duplex, head: Buffer, req: http.IncomingMessage, at: { socket: string; path: string }) {
  const daemon = net.connect(at.socket, () => {
    const lines = [`${req.method ?? 'POST'} ${at.path} HTTP/1.1`]
    for (let i = 0; i + 1 < req.rawHeaders.length; i += 2) {
      lines.push(`${req.rawHeaders[i] ?? ''}: ${req.rawHeaders[i + 1] ?? ''}`)
    }
    daemon.write(`${lines.join('\r\n')}\r\n\r\n`)
    daemon.write(head)
    client.pipe(daemon)
    daemon.pipe(client)
  })
  daemon.on('error', () => client.destroy())
  client.on('error', () => daemon.destroy())
  client.on('close', () => daemon.destroy())
}

function refuseUpgrade(client: Duplex, e: unknown): void {
  const { status, message } = failure(e)
  const body = errorBody(message)
  client.end(
    `HTTP/1.1 ${String(status)} Refused\r\nContent-Type: application/json\r\n` +
      `Content-Length: ${String(Buffer.byteLength(body))}\r\nConnection: close\r\n\r\n${body}`,
  )
}

/** One agent's guarded Docker socket. */
export interface DockerProxy {
  close: () => Promise<void>
}

/** Listens on `socketPath`, decides each request with `policy`, forwards what passes to `daemon`. */
export async function startDockerProxy(socketPath: string, daemon: string, policy: Policy): Promise<DockerProxy> {
  fs.rmSync(socketPath, { force: true })
  const streams = new Set<Duplex>()
  const server = http.createServer((req, res) => {
    const { version, path, query } = splitPath(req.url ?? '/')
    let read = false
    const json = async () => {
      read = true
      return readJson(req)
    }
    decide({ method: req.method ?? 'GET', path, query, json }, policy)
      .then(async (decision) => {
        if (decision.kind === 'build') {
          await build(req, res, { socket: daemon, version, prepared: decision.build }, policy)
          return
        }
        forward(req, res, { socket: daemon, version, decision, read })
      })
      .catch((e: unknown) => {
        const { status, message } = failure(e)
        reply(res, status, message)
      })
  })
  server.on('upgrade', (req: http.IncomingMessage, client: Duplex, head: Buffer) => {
    const { version, path, query } = splitPath(req.url ?? '/')
    const json = async () =>
      Promise.reject(new DockerRefusal("Seti's Docker access does not allow a body on this stream", 400))
    decide({ method: req.method ?? 'POST', path, query, json }, policy)
      .then((decision) => {
        if (decision.kind !== 'forward' || decision.body !== undefined) {
          throw new DockerRefusal("Seti's Docker access does not allow this request as a stream", 400)
        }
        streams.add(client)
        client.on('close', () => streams.delete(client))
        upgrade(client, head, req, { socket: daemon, path: target(version, decision.path, decision.query) })
      })
      .catch((e: unknown) => {
        refuseUpgrade(client, e)
      })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(socketPath, () => {
      fs.chmodSync(socketPath, 0o600)
      resolve()
    })
  })
  return {
    close: async () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
        server.closeAllConnections()
        for (const stream of streams) {
          stream.destroy()
        }
        fs.rmSync(socketPath, { force: true })
      }),
  }
}
