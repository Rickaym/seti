import fs from 'node:fs'
import http, { type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import https from 'node:https'
import type { Duplex } from 'node:stream'
import type tls from 'node:tls'
import type { ReachVia } from '@seti/shared'
import {
  answer,
  answerLate,
  NO_CLAUDE_CREDENTIAL,
  parseAuthority,
  refusalReason,
  refusalText,
  refuseSocket,
  signInExpiredText,
  type Target,
  UPGRADED_CLAUDE,
  UPGRADED_WRITE,
} from './egress-answers.js'
import { ANTHROPIC_HOST, ANTHROPIC_HOSTS, anthropicRefusal } from './egress-anthropic.js'
import { isAwsCredentialsPath, serveAwsCredentials, type EgressAws } from './egress-aws.js'
import { headersForBody } from './egress-body.js'
import { serveCodex, type CodexCredential } from './egress-codex.js'
import { directAddress, type EgressCredentials, INTERCEPTED_HOSTS, isGitHub, withoutHopByHop } from './egress-hosts.js'
import { LoopbackSlot, type ProxyHandlers } from './egress-loopback.js'
import type { MailDeliver } from './egress-mail.js'
import { outgoingRequest, type Outgoing } from './egress-outgoing.js'
import { keyRequest, type EgressPlaceholder, type Keyed, type Refusal } from './egress-placeholders.js'
import { relayUpgrade, terminateTls, tunnel } from './egress-relay.js'
import { relayRenewing } from './egress-replay.js'
import { byRule, routeOf, writes, type Routed } from './egress-route.js'
import { ruleCovers, type EgressRule } from './egress-rules.js'
import { bodyOf, relay } from './egress-send.js'
import { gateWrite, writeGate, type WriteCheck } from './egress-write-gate.js'
import { errorText } from './error-text.js'
import type { SandboxCa } from './sandbox-ca.js'

/** Where connections for a host really go; tests point them at local fakes. */
export interface Upstream {
  address: (host: string, port: number) => Promise<Target>
  tls?: tls.ConnectionOptions
}

export interface EgressOptions {
  socketPath: string
  /** The allowlist in force, read for every new connection so edits apply at once. */
  allowed: () => Promise<readonly string[]>
  ca: SandboxCa
  credentials: EgressCredentials
  codexCredential?: CodexCredential
  /**
   * Headers for other hosts, such as MCP sign-ins and the task's connections: their hosts
   * are allowed on their port and intercepted so the proxy can set them.
   */
  rules?: () => readonly EgressRule[]
  /** The task's connections as placeholders: their hosts are allowed and intercepted like rules'. */
  placeholders?: () => readonly EgressPlaceholder[]
  /** The runtime's model hosts, fixed by its grant: bodies to them stream unread and unswapped. */
  modelHosts?: () => readonly string[]
  /** A request carried placeholders toward a host their keys do not allow, and was refused. */
  onBlocked?: (host: string, names: readonly string[]) => void
  /** Whether the task may use a claude.ai connector, by its id; every one when left out. */
  connectorAllowed?: (id: string) => boolean
  /** The task's AWS: its credentials endpoint and AWS hosts, while the task has it on. */
  aws?: EgressAws
  /** Whether the task may reach host:port for ssh: the first hop of one of its ssh hosts. */
  ssh?: (authority: string) => Promise<boolean>
  onRefused?: (host: string, port: number) => void
  /** A request left for its host by this route; a tunnel counts once, since its requests are unread. */
  onAllowed?: (target: Target, via: ReachVia, write: boolean) => void
  /** A request went unsent because the host's sign-in to this MCP server expired. */
  onSignInExpired?: (server: string) => void
  /** Decides each credentialed GitHub write before it leaves; every write passes when left out. */
  writeCheck?: WriteCheck
  /** Delivers a Gmail reply the user allowed instead of Google's server; all pass when left out. */
  mailDeliver?: MailDeliver
  upstream?: Upstream
}

export interface EgressProxy {
  socketPath: string
  close: () => Promise<void>
  /**
   * Opens the loopback listener for an unsandboxed agent with this token, preferring `port`, or
   * closes it for null; the port it listens on, or null.
   */
  loopback: (open: { token: string; port: number } | null) => Promise<number | null>
}

const DIRECT: Upstream = { address: directAddress }

/** One HTTP proxy per sandboxed task, on a unix socket only that task's sandbox mounts. */
class Egress {
  private readonly options: EgressOptions
  private readonly upstream: Upstream
  private readonly agent = new https.Agent({ keepAlive: true })
  private readonly interceptedTarget = new WeakMap<object, Routed>()
  private readonly tunnels = new Set<Duplex>()
  private readonly server: http.Server
  private readonly intercepted: http.Server
  private readonly handlers: ProxyHandlers
  private readonly slot: LoopbackSlot

  constructor(options: EgressOptions) {
    this.options = options
    this.upstream = options.upstream ?? DIRECT
    this.handlers = {
      request: (req, res) => {
        void answerLate(res, async () => this.onRequest(req, res))
      },
      connect: (req, socket, head) => {
        void answerLate(socket, async () => this.onConnect(req, socket, head))
      },
    }
    this.slot = new LoopbackSlot(this.handlers)
    this.server = http.createServer({ requestTimeout: 0 }, this.handlers.request)
    this.intercepted = http.createServer({ requestTimeout: 0 }, (req, res) => {
      this.onIntercepted(req, res)
    })
    this.intercepted.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      void answerLate(socket, async () => this.onUpgrade(req, socket, head))
    })
    this.server.on('connect', this.handlers.connect)
    for (const server of [this.server, this.intercepted]) {
      server.on('clientError', (_e, socket) => {
        socket.destroy()
      })
    }
  }

  async listen(): Promise<void> {
    fs.rmSync(this.options.socketPath, { force: true })
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.options.socketPath, () => {
        this.server.off('error', reject)
        resolve()
      })
    })
  }

  async loopback(open: { token: string; port: number } | null): Promise<number | null> {
    return this.slot.set(open)
  }

  async close(): Promise<void> {
    await this.loopback(null)
    this.agent.destroy()
    for (const socket of this.tunnels) {
      socket.destroy()
    }
    this.server.closeAllConnections()
    this.intercepted.closeAllConnections()
    await new Promise<void>((resolve) => {
      this.server.close(() => {
        resolve()
      })
    })
    fs.rmSync(this.options.socketPath, { force: true })
  }

  private rulesFor(target: Target): EgressRule[] {
    try {
      return (this.options.rules?.() ?? []).filter((rule) => ruleCovers(rule, target.host, target.port))
    } catch {
      return []
    }
  }

  private placeholders(): readonly EgressPlaceholder[] {
    try {
      return this.options.placeholders?.() ?? []
    } catch {
      return []
    }
  }

  /** The connections the proxy looks for in a body to the target: none on a model host. */
  private bodyEntries(target: Target): readonly EgressPlaceholder[] {
    return (this.options.modelHosts?.() ?? []).includes(target.host) ? [] : this.placeholders()
  }

  private async withKeys(target: Target, path: string, headers: IncomingHttpHeaders): Promise<Keyed | Refusal> {
    return keyRequest({ target, path, headers }, this.placeholders(), this.options.onBlocked)
  }

  /** The route that lets the target through; unreadable settings allow only Claude (fail closed). */
  private async route(target: Target): Promise<ReachVia | null> {
    const inputs = { rules: this.rulesFor(target), placeholders: this.placeholders(), checks: this.options }
    return routeOf(target, { ...inputs, modelHosts: this.options.modelHosts?.() ?? [] })
  }

  private refused({ host, port }: Target): string {
    this.options.onRefused?.(host, port)
    return refusalText(host, port)
  }

  private counted(target: Routed, write: boolean): void {
    this.options.onAllowed?.(target, target.via, write)
  }

  private expired(server: string): string {
    this.options.onSignInExpired?.(server)
    return signInExpiredText(server)
  }

  /** Origin-form requests are Claude API calls through ANTHROPIC_BASE_URL; others plain HTTP. */
  private async onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = req.url ?? '/'
    if (url.startsWith('/codex/')) {
      return serveCodex(req, res, this.options.codexCredential)
    }
    if (isAwsCredentialsPath(url)) {
      return serveAwsCredentials(req, res, this.options.aws)
    }
    if (url.startsWith('/')) {
      return this.forward({ host: ANTHROPIC_HOST, port: 443, via: 'model' }, req, res)
    }
    if (!URL.canParse(url) || new URL(url).protocol !== 'http:') {
      answer(res, 400, 'Seti sandbox proxy: send https through CONNECT')
      return
    }
    const parsed = new URL(url)
    const named = { host: parsed.hostname.toLowerCase(), port: Number(parsed.port === '' ? '80' : parsed.port) }
    const via = await this.route(named)
    if (via === null) {
      answer(res, 403, this.refused(named))
      return
    }
    const target = { ...named, via }
    const keyed = await this.withKeys(target, `${parsed.pathname}${parsed.search}`, req.headers)
    if ('status' in keyed) {
      answer(res, keyed.status, keyed.body)
      req.resume()
      return
    }
    const plan = await bodyOf({ target, req, res }, this.bodyEntries(target), this.options)
    const address = plan === null ? null : await this.reach(target)
    if (address instanceof Error) {
      answer(res, 502, address.message)
    }
    if (plan === null || address === null || address instanceof Error) {
      return
    }
    this.counted(target, writes(target.host, req.method, keyed.path))
    const out = http.request({
      host: address.host,
      port: address.port,
      method: req.method,
      path: keyed.path,
      headers: headersForBody({ ...withoutHopByHop(keyed.headers), host: parsed.host }, plan),
    })
    relay({ host: target.host, req, res, plan }, out)
  }

  private onIntercepted(req: IncomingMessage, res: ServerResponse): void {
    const target = this.interceptedTarget.get(req.socket)
    if (target === undefined) {
      answer(res, 400, 'Seti sandbox proxy: unknown connection')
      return
    }
    void answerLate(res, async () => this.forward(target, req, res))
  }

  /** WebSocket handshakes on intercepted hosts get the same keys, credentials and checks. */
  private async onUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => {
      socket.destroy()
    })
    const target = this.interceptedTarget.get(req.socket)
    if (target === undefined) {
      refuseSocket(socket, 400, 'Bad Request', 'Seti sandbox proxy: unknown connection')
      return
    }
    if (ANTHROPIC_HOSTS.includes(target.host)) {
      refuseSocket(socket, 403, 'Forbidden', UPGRADED_CLAUDE)
      return
    }
    const keyed = await this.withKeys(target, req.url ?? '/', req.headers)
    if ('status' in keyed) {
      refuseSocket(socket, keyed.status, keyed.reason, keyed.body)
      return
    }
    if (writes(target.host, req.method, keyed.path) && isGitHub(target.host)) {
      refuseSocket(socket, 403, 'Forbidden', UPGRADED_WRITE)
      return
    }
    const prepared = await this.outgoing(target, keyed)
    if (prepared !== null && prepared.expired !== null) {
      refuseSocket(socket, 403, 'Forbidden', this.expired(prepared.expired))
      return
    }
    const address = prepared === null ? new Error('Seti has no Claude credential') : await this.reach(target)
    if (prepared === null || address instanceof Error) {
      refuseSocket(socket, 502, 'Bad Gateway', address instanceof Error ? address.message : 'Seti sandbox proxy')
      return
    }
    this.counted(target, false)
    const upgrade = { connection: 'Upgrade', upgrade: req.headers.upgrade ?? 'websocket' }
    const out = https.request({
      ...this.upstream.tls,
      host: address.host,
      port: address.port,
      servername: target.host,
      method: req.method,
      path: keyed.path,
      headers: { ...prepared.headers, ...upgrade },
      agent: false,
    })
    relayUpgrade(target.host, socket, head, out)
  }

  private async reach(target: Target): Promise<Target | Error> {
    try {
      return await this.upstream.address(target.host, target.port)
    } catch (e) {
      return new Error(`Seti sandbox proxy could not reach ${target.host}: ${errorText(e)}`)
    }
  }

  /** Seti's own token on its hosts, else the task's connection headers; null without Claude's. */
  private async outgoing(target: Target & { method?: string | undefined }, keyed: Keyed): Promise<Outgoing | null> {
    const { credentials, allowed } = this.options
    return outgoingRequest(target, keyed, { credentials, allowed, rules: this.rulesFor(target) })
  }

  private async forward(target: Routed, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const keyed = await this.withKeys(target, req.url ?? '/', req.headers)
    if ('status' in keyed) {
      answer(res, keyed.status, keyed.body)
      req.resume()
      return
    }
    const planned = await bodyOf({ target, req, res }, this.bodyEntries(target), this.options)
    if (planned === null) {
      return
    }
    const request = { host: target.host, method: req.method, path: keyed.path }
    const barred = anthropicRefusal(request, this.options.connectorAllowed)
    if (barred !== null) {
      answer(res, 403, barred, 'application/json')
      req.resume()
      return
    }
    const prepared = await this.outgoing({ ...target, method: req.method }, keyed)
    if (prepared === null) {
      answer(res, 401, NO_CLAUDE_CREDENTIAL, 'application/json')
      req.resume()
      return
    }
    if (prepared.expired !== null) {
      answer(res, 403, this.expired(prepared.expired))
      req.resume()
      return
    }
    const gate = writeGate(prepared.headers.authorization, this.options.writeCheck, this.upstream, this.agent)
    const plan = await gateWrite({ target, req, res, plan: planned, lookup: gate.lookup }, gate.check)
    if (plan === null) {
      return
    }
    const { headers, applied, url } = prepared
    const named = { applied, swapped: keyed.swapped }
    const address = await this.reach(target)
    if (address instanceof Error) {
      answer(res, 502, address.message)
      req.resume()
      return
    }
    this.counted(target, writes(target.host, req.method, keyed.path))
    const send = (sent: http.OutgoingHttpHeaders) =>
      https.request({
        ...this.upstream.tls,
        host: address.host,
        port: address.port,
        servername: target.host,
        method: req.method,
        path: keyed.path,
        headers: sent,
        agent: this.agent,
      })
    const renewable = applied.filter((entry) => entry.rule.renew !== undefined)
    if (renewable.length === 0 || url === null) {
      relay({ host: target.host, req, res, plan, sent: named }, send(headersForBody(headers, plan)))
      return
    }
    await relayRenewing({
      host: target.host,
      url,
      req,
      plan,
      res,
      headers,
      renewable,
      send,
      sent: named,
      answer: (status, body) => {
        answer(res, status, body)
      },
    })
  }

  private async onConnect(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    this.tunnels.add(socket)
    socket.on('error', () => {
      socket.destroy()
    })
    socket.on('close', () => {
      this.tunnels.delete(socket)
    })
    const named = parseAuthority(req.url ?? '')
    if (named === null) {
      refuseSocket(socket, 400, 'Bad Request', 'Seti sandbox proxy: CONNECT needs host:port')
      return
    }
    const via = await this.route(named)
    if (via === null) {
      refuseSocket(socket, 403, refusalReason(named.host, named.port), this.refused(named))
      return
    }
    const target = { ...named, via }
    const intercepted = (target.port === 443 && INTERCEPTED_HOSTS.includes(target.host)) || byRule(via)
    if (intercepted && this.options.ca.covers(target.host)) {
      await this.intercept(target, socket, head)
      return
    }
    const address = await this.reach(target)
    if (!(address instanceof Error)) {
      this.counted(target, false)
    }
    tunnel(target.host, address, socket, head)
  }

  private async intercept(target: Routed, socket: Duplex, head: Buffer): Promise<void> {
    const secure = await terminateTls(target, socket, head, this.options.ca)
    if (secure !== null) {
      this.interceptedTarget.set(secure, target)
      this.intercepted.emit('connection', secure)
    }
  }
}

/** Starts the egress proxy on its unix socket; resolves once it accepts connections. */
export async function startEgressProxy(options: EgressOptions): Promise<EgressProxy> {
  const egress = new Egress(options)
  await egress.listen()
  return {
    socketPath: options.socketPath,
    close: async () => egress.close(),
    loopback: async (open) => egress.loopback(open),
  }
}
