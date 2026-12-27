import { z } from 'zod'

/** The longest the proxy holds a write open while Seti asks the user about it. */
export const EGRESS_HOLD_MINUTES = 15

/** The destructive GitHub changes that ask first, inside the user's organisations and in Bypass. */
export const EGRESS_DANGERS = [
  'repo_delete',
  'branch_delete',
  'tag_delete',
  'protection',
  'visibility',
  'access',
  'release_publish',
  'release_delete',
  'package_delete',
  'secret',
  'variable',
  'deploy_key',
  'webhook',
] as const
export type EgressDanger = (typeof EGRESS_DANGERS)[number]

/** A full git commit id, SHA-1 or SHA-256, as a merge's card names the head it pins. */
export const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** The most of a merge commit's subject and body the proxy reads for the card. */
export const MERGE_SUBJECT_MAX = 1000
export const MERGE_BODY_MAX = 8000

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
  /** A destructive change the request makes, which asks whatever else lets writes through. */
  danger: z
    .object({
      kind: z.enum(EGRESS_DANGERS),
      target: z.string().max(200).nullable(),
      detail: z.string().max(200).nullable(),
    })
    .nullable(),
  /** The pull request a merge names, by number from a REST path or by node id from GraphQL. */
  merge: z
    .object({
      number: z.int().positive().nullable(),
      node: z.string().max(200).nullable(),
      method: z.enum(['merge', 'squash', 'rebase']).nullable(),
      auto: z.boolean(),
      /** The merge commit's subject and body as the request sets them, the body cut at its cap. */
      subject: z.string().max(MERGE_SUBJECT_MAX).nullable().optional(),
      body: z.string().max(MERGE_BODY_MAX).nullable().optional(),
    })
    .nullable(),
  /**
   * Whether each branch the write updates is the default or a protected one, as GitHub told the
   * proxy with the write's own credential; true where it could not tell.
   */
  bases: z
    .array(
      z.object({
        branch: z.string().max(300),
        base: z.boolean(),
        /** GitHub said the branch itself is a base one, not the head of a PR set to auto-merge. */
        own: z.boolean().optional(),
      }),
    )
    .max(50)
    .optional(),
  /**
   * The request may change which branch a pull request merges into: its base, the name of a
   * branch or the repository's default branch.
   */
  retargets: z.boolean().optional(),
  /** The one pull request such an edit names by GraphQL node id, where the path names none. */
  edits: z.string().max(200).optional(),
  /**
   * A SHA-256 of the body the proxy read, or a value of its own where it read none, so that only
   * a byte-identical retry waits on another request's answer.
   */
  digest: z.string().max(80).optional(),
})
export type EgressWrite = z.infer<typeof egressWrite>

/**
 * What Seti answers the proxy for a write: let it through, or the refusal the client gets. A
 * merge the user allowed carries the head commit the card showed, which the proxy holds it to.
 */
export const egressWriteAnswer = z.discriminatedUnion('allow', [
  z.object({
    allow: z.literal(true),
    head: z.string().regex(COMMIT_ID).optional(),
  }),
  z.object({ allow: z.literal(false), status: z.int(), reason: z.string().max(200), body: z.string().max(2000) }),
])
export type EgressWriteAnswer = z.infer<typeof egressWriteAnswer>
