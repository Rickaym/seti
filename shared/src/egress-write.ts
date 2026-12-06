import { z } from 'zod'

/** The longest the proxy holds a write open while Seti asks the user about it. */
export const EGRESS_HOLD_MINUTES = 15

/** A write a sandboxed process sends to GitHub: a git push, or an API or GraphQL write. */
export const EGRESS_WRITE_KINDS = ['push', 'api'] as const
export type EgressWriteKind = (typeof EGRESS_WRITE_KINDS)[number]

/**
 * A credentialed write the agent's egress proxy holds until Seti decides it, as the proxy
 * read it: host, method, path without its query, `owner/repo` where the path names one, and
 * the refs a push updates. It carries no header, body or value.
 */
export const egressWrite = z.object({
  host: z.string().min(1).max(253),
  method: z.string().min(1).max(16),
  path: z.string().max(2000),
  kind: z.enum(EGRESS_WRITE_KINDS),
  repo: z.string().max(200).nullable(),
  refs: z.array(z.string().max(300)).max(50),
  /** The GraphQL mutations a request runs, by field name. */
  mutations: z.array(z.string().max(100)).max(20),
  /** The pull request a merge names, by number from a REST path or by node id from GraphQL. */
  merge: z
    .object({
      number: z.int().positive().nullable(),
      node: z.string().max(200).nullable(),
      method: z.enum(['merge', 'squash', 'rebase']).nullable(),
      auto: z.boolean(),
    })
    .nullable(),
})
export type EgressWrite = z.infer<typeof egressWrite>

/** What Seti answers the proxy for a write: let it through, or the refusal the client gets. */
export const egressWriteAnswer = z.discriminatedUnion('allow', [
  z.object({ allow: z.literal(true) }),
  z.object({ allow: z.literal(false), status: z.int(), reason: z.string().max(200), body: z.string().max(2000) }),
])
export type EgressWriteAnswer = z.infer<typeof egressWriteAnswer>
