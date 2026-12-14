import { PREVIEW_LABEL, startAgentInput, type PrRow } from '@seti/shared'
import { z } from 'zod'
import { capOf } from '../agent-cap.js'
import { startAgent } from '../agent-start.js'
import { PREVIEWS_OFF, requestPreview } from '../pr-preview.js'
import { findPr, listPrs } from '../prs.js'
import { anyTask, pickOne } from './refs.js'
import { setiTool, ToolRefusal } from './tool.js'

const PR_URL = /github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/i
const NUMBER = /\d+/g

const prRef = z
  .string()
  .trim()
  .min(1)
  .describe('The PR by URL, repo#number, number, title words, or the agent it is linked to.')

const openPrs = async () => (await listPrs()).prs

/** The PR as a slim row, as list and get answers show it. */
const prBrief = (pr: PrRow) => ({
  key: pr.key,
  url: pr.url,
  repo: pr.repo_slug,
  number: pr.number,
  title: pr.title,
  author: pr.author,
  draft: pr.draft,
  head_ref: pr.head_ref,
  base_ref: pr.base_ref,
  updated_at: pr.updated_at,
  ci: pr.ci,
  review_decision: pr.review_decision,
  mergeable: pr.mergeable,
  tasks: pr.tasks,
})

async function prByUrl(prs: readonly PrRow[], match: RegExpExecArray): Promise<PrRow> {
  const [, owner = '', name = '', number = ''] = match
  const url = `https://github.com/${owner}/${name}/pull/${number}`
  const found = prs.find((pr) => pr.url.toLowerCase() === url.toLowerCase()) ?? (await findPr(url))
  if (found === null) {
    throw new ToolRefusal(`${owner}/${name}#${number} is merged, closed, or out of reach of Seti's GitHub login.`)
  }
  return found
}

function prByNumber(prs: readonly PrRow[], ref: string, number: number): PrRow {
  const words = ref
    .toLowerCase()
    .replace(NUMBER, ' ')
    .split(/[^a-z0-9.-]+/)
  const byNumber = prs.filter((pr) => pr.number === number)
  const narrowed = byNumber.filter((pr) => words.some((w) => w.length > 1 && pr.repo_slug.toLowerCase().includes(w)))
  const found = narrowed.length > 0 ? narrowed : byNumber
  if (found.length !== 1 || found[0] === undefined) {
    const shown = found.map((pr) => `${pr.repo_slug}#${String(pr.number)}`).join(', ')
    throw new ToolRefusal(found.length === 0 ? `No open PR #${String(number)}.` : `"${ref}" matches ${shown}.`)
  }
  return found[0]
}

/** The open PR a reference names by URL, number, key or title, or by the agent linked to it. */
async function resolvePr(ref: string): Promise<PrRow> {
  const prs = await openPrs()
  const url = PR_URL.exec(ref)
  if (url !== null) {
    return prByUrl(prs, url)
  }
  const numbers = ref.match(NUMBER) ?? []
  if (numbers.length === 1) {
    return prByNumber(prs, ref, Number(numbers[0]))
  }
  try {
    return pickOne(prs, ref, 'open PR', (pr) => [pr.key, pr.title])
  } catch (e) {
    const task = await anyTask(ref).catch(() => null)
    const linked = task === null ? [] : prs.filter((pr) => task.pr_urls.includes(pr.url))
    const [only] = linked
    if (only === undefined) {
      throw e
    }
    if (linked.length > 1) {
      throw new ToolRefusal(
        `${task?.title ?? ref} has ${String(linked.length)} open PRs: ${linked.map((pr) => pr.url).join(', ')}.`,
      )
    }
    return only
  }
}

const listPrsTool = setiTool({
  name: 'list_prs',
  description:
    "List the open pull requests Seti's GitHub login wrote and those agents opened or linked, in any repo, newest first, as slim rows with CI, review, merge state and linked agents. Use get_pr for one PR's checks, review threads and preview.",
  input: {},
  run: async () => {
    const list = await listPrs()
    return { viewer: list.viewer, error: list.error, more_not_listed: list.more, prs: list.prs.map(prBrief) }
  },
})

const getPr = setiTool({
  name: 'get_pr',
  description:
    'One open pull request in detail: checks with failing names, unresolved review threads, review, merge conflicts, labels, preview, related PRs and linked agents.',
  input: { pr: prRef },
  run: async ({ pr: ref }) => {
    const row = await resolvePr(ref)
    const pr = await findPr(row.url)
    if (pr === null) {
      throw new ToolRefusal(
        `GitHub gave no detail for ${row.repo_slug}#${String(row.number)}; it may have just closed.`,
      )
    }
    return {
      ...prBrief(pr),
      unresolved_threads: pr.unresolved_threads,
      labels: pr.labels,
      checks: pr.checks.map(({ name, state, url }) => ({ name, state, url })),
      preview: pr.preview,
      related: pr.related,
    }
  },
})

const requestPreviewTool = setiTool({
  name: 'request_preview',
  description: `Request a preview: adds the ${PREVIEW_LABEL} label to an open PR on GitHub, or removes and re-adds it, so the preview workflow deploys its head commit.`,
  input: { pr: prRef },
  run: async ({ pr: ref }) => {
    const pr = await resolvePr(ref)
    const list = await listPrs()
    if (!list.previews_on) {
      throw new ToolRefusal(PREVIEWS_OFF)
    }
    const [owner = '', name = ''] = pr.repo_slug.split('/')
    return requestPreview(owner, name, pr.number)
  },
})

const startAgentFromPr = setiTool({
  name: 'start_agent_from_pr',
  description:
    "Start a new agent on an open PR, linked to it; the agent clones the repo into its own folder and checks out the PR's branch. It runs sandboxed with at most your own access and Seti control Self, never Full.",
  input: {
    pr: prRef,
    instructions: z.string().trim().min(1).describe('What the new agent should do on the PR.'),
    title: startAgentInput.shape.title,
  },
  run: async ({ pr: ref, instructions, title }, ctx) => {
    const pr = await resolvePr(ref)
    const prompt = [
      `Work on pull request #${String(pr.number)} in ${pr.repo_slug}: ${pr.title}`,
      pr.url,
      '',
      `Clone ${pr.repo_slug} into your working folder and check out the PR's branch, ${pr.head_ref}.`,
      `The PR merges ${pr.head_ref} into ${pr.base_ref}. Commit your changes and push them to that branch.`,
      '',
      `Task: ${instructions}`,
    ].join('\n')
    const input = startAgentInput.parse({
      title: title ?? `PR #${String(pr.number)}: ${pr.title}`,
      prompt,
      pr_urls: [pr.url],
      workspace_id: ctx.caller.workspace_id,
    })
    const task = await startAgent(input, await capOf(ctx.caller))
    return { id: task.id, title: task.title, status: task.status, cwd: task.cwd, setup: task.setup }
  },
})

export const PR_TOOLS = [listPrsTool, getPr, requestPreviewTool, startAgentFromPr]
