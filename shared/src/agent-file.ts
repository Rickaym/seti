import { z } from 'zod'
import { ATTACHMENT_FILE_MAX } from './attachment-limits.js'
import { workspaceId } from './workspaces.js'

/** What the first line of an agent file names itself, so another kind of file is refused early. */
export const AGENT_FILE_FORMAT = 'seti-agent'
/**
 * The layout this Seti writes. It also reads version 1, which always held the whole conversation;
 * a file of any other version is refused whole.
 */
export const AGENT_FILE_VERSION = 2
export const AGENT_FILE_VERSIONS: readonly number[] = [1, AGENT_FILE_VERSION]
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

/** Where a clone sat in its folder: `.` or plain names joined by `/`, none hidden or an option. */
const repoPath = z
  .string()
  .max(200)
  .regex(/^(?:\.|\w[\w.-]{0,99}(?:\/\w[\w.-]{0,99})*)$/)

export const agentFileRepo = z.strictObject({ path: repoPath, slug: githubSlug, branch: branchName.nullable() })
export type AgentFileRepo = z.infer<typeof agentFileRepo>

const manifestFields = {
  format: z.literal(AGENT_FILE_FORMAT),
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
}

/** How much of the conversation a file holds: all of it, or what follows its last compaction. */
export const agentFilePart = z.enum(['whole', 'since_compaction'])
export type AgentFilePart = z.infer<typeof agentFilePart>

/** The first line of an agent file: what the agent was, never what it could reach. */
export const agentFileManifest = z
  .strictObject({
    ...manifestFields,
    version: z.literal(AGENT_FILE_VERSION),
    part: agentFilePart,
    /** When the compaction the file starts at happened; null for the whole conversation. */
    since: z.iso.datetime({ offset: true }).nullable(),
  })
  .refine((manifest) => (manifest.part === 'whole') === (manifest.since === null), 'part and since disagree')
export type AgentFileManifest = z.infer<typeof agentFileManifest>

/** A version 1 manifest, from before a file could start at a compaction. */
export const agentFileManifestV1 = z.strictObject({ ...manifestFields, version: z.literal(1) })

/** Loads an agent file the user uploaded through `/api/uploads` as a new agent. */
export const importAgentFileInput = z.strictObject({
  upload_id: z.uuid(),
  /** Left out, the agent joins the first workspace. */
  workspace_id: workspaceId.optional(),
})
export type ImportAgentFileInput = z.input<typeof importAgentFileInput>
