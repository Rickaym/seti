import { z } from 'zod'
import { ATTACHMENT_FILE_MAX } from './attachment-limits.js'
import { workspaceId } from './workspaces.js'

/** What the first line of an agent file names itself, so another kind of file is refused early. */
export const AGENT_FILE_FORMAT = 'seti-agent'
/** The one layout this Seti writes and reads; a file of another version is refused whole. */
export const AGENT_FILE_VERSION = 1
/** The end of an agent file's name: gzip of JSON lines, the manifest first. */
export const AGENT_FILE_SUFFIX = '.seti-agent.gz'

/** Caps an agent file must keep: what is sent, what it unpacks to, and its lines. */
export const AGENT_FILE_LIMITS = {
  packedBytes: ATTACHMENT_FILE_MAX,
  unpackedBytes: 128 * 1024 * 1024,
  lines: 100_000,
  lineBytes: 8 * 1024 * 1024,
  repos: 20,
} as const

/** A GitHub `owner/repo`. */
const githubSlug = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/)

/** A branch name in the plain characters git allows, never with `..` or a leading `-` or `/`. */
const branchName = z
  .string()
  .max(200)
  .regex(/^\w[\w./-]*$/)
  .refine((name) => !name.includes('..') && !name.endsWith('/') && !name.endsWith('.lock'), 'not a branch name')

/** Where a clone sat inside the agent's folder: `.` or plain names joined by `/`, none hidden. */
const repoPath = z
  .string()
  .max(200)
  .regex(/^(?:\.|[A-Za-z0-9_-][A-Za-z0-9_.-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*)$/)

export const agentFileRepo = z.strictObject({ path: repoPath, slug: githubSlug, branch: branchName.nullable() })
export type AgentFileRepo = z.infer<typeof agentFileRepo>

/** The first line of an agent file: what the agent was, never what it could reach. */
export const agentFileManifest = z.strictObject({
  format: z.literal(AGENT_FILE_FORMAT),
  version: z.literal(AGENT_FILE_VERSION),
  seti_version: z.string().regex(/^[0-9A-Za-z.+-]{1,40}$/),
  runtime: z.literal('claude'),
  model: z
    .string()
    .regex(/^[\w.:@/[\]-]{1,100}$/)
    .nullable(),
  title: z.string().trim().min(1).max(200),
  created_at: z.iso.datetime({ offset: true }),
  exported_at: z.iso.datetime({ offset: true }),
  repos: z.array(agentFileRepo).max(AGENT_FILE_LIMITS.repos),
})
export type AgentFileManifest = z.infer<typeof agentFileManifest>

/** Loads an agent file the user uploaded through `/api/uploads` as a new agent. */
export const importAgentFileInput = z.strictObject({
  upload_id: z.uuid(),
  /** Left out, the agent joins the first workspace. */
  workspace_id: workspaceId.optional(),
})
export type ImportAgentFileInput = z.input<typeof importAgentFileInput>
