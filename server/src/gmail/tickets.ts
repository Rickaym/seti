import { isRecord, mcpToolName, type NodeAnswer } from '@seti/shared'
import { callHash } from '../permission-grants.js'
import { replyArgs } from './args.js'
import { miss, planTicket, readAnswerable, type Planned } from './ticket-plan.js'

/** How long an allowed reply waits for its request, and how long its delivery's outcome is kept. */
const TICKET_MS = 10 * 60_000

type Answer = NodeAnswer<'mail.deliver'>

interface Ticket {
  server: string
  at: number
  planned: Promise<Planned>
  /** The delivery once the proxy claimed the ticket; a repeat or a re-allow gets the same. */
  outcome: Promise<Answer> | null
}

/** Allowed replies by task, bare tool and the hash of their exact arguments. */
const tickets = new Map<string, Ticket>()

const keyOf = (taskId: string, tool: string, hash: string) => `${taskId}\n${tool}\n${hash}`

function prune(now: number): void {
  for (const [key, ticket] of tickets) {
    if (now - ticket.at > TICKET_MS) {
      tickets.delete(key)
    }
  }
}

/**
 * Notes a Gmail reply Seti allowed, by its full MCP tool name and exact arguments, so the agent's
 * proxy hands its request to the control plane instead of Google (THR-25). Planning starts now,
 * from what the agent read this turn; a call that is not a threaded reply gets no ticket. An
 * identical reply allowed again within the window keeps the first ticket and its outcome, so a
 * retried call never goes out twice.
 */
export function noteMailTicket(taskId: string, name: string, input: unknown): void {
  const tool = mcpToolName(name)
  const server = name.split('__')[1]
  const args = tool !== undefined && isRecord(input) ? replyArgs(tool, input) : null
  if (args === null || server === undefined || !isRecord(input)) {
    return
  }
  const now = Date.now()
  prune(now)
  const key = keyOf(taskId, args.tool, callHash(args.tool, input))
  if (tickets.has(key)) {
    return
  }
  const read = readAnswerable(taskId, server, args)
  const planned = planTicket(taskId, server, args, read).catch(() => miss('plan_error'))
  tickets.set(key, { server, at: now, planned, outcome: null })
}

/**
 * Claims the ticket of a reply the proxy holds and starts its delivery once; a repeat of the
 * same request gets the first delivery's outcome, kept for the window after it ends, never a
 * second send. Null when Seti allowed no such call.
 */
export function claimMailTicket(
  taskId: string,
  call: { tool: string; hash: string },
  deliver: (planned: Promise<Planned>) => Promise<Answer>,
  server?: string,
): Promise<Answer> | null {
  prune(Date.now())
  const key = keyOf(taskId, call.tool, call.hash)
  const ticket = tickets.get(key)
  if (ticket === undefined || (server !== undefined && ticket.server !== server)) {
    return null
  }
  if (ticket.outcome === null) {
    ticket.at = Date.now()
    ticket.outcome = deliver(ticket.planned).finally(async () => {
      ticket.at = Date.now()
      // Only a failed plan is safe to replace on fresh approval. Keep every attempted send.
      if (!(await ticket.planned).ok && tickets.get(key) === ticket) {
        tickets.delete(key)
      }
    })
  }
  return ticket.outcome
}
