import type { ModAgents, ModAttachment, ModFilePlace } from '@seti/mod-api'
import type { AttachmentRef, FileRoot } from '@seti/shared'
import { apiGet, apiPost, apiPut, RequestError } from '@/api'
import { tokenFor } from '@/lib/attachments'
import { sendUpload } from '@/lib/upload-request'
import { filesPath } from '@/panels/files/files-api'
import { openInTask } from '@/panels/files/open-in-task'

const agentPath = (agent: string) => `/tasks/${encodeURIComponent(agent)}`

/** Stages each file as the reply box does; the prompt names a file by its token or gets it after. */
async function staged(files: readonly ModAttachment[]): Promise<AttachmentRef[]> {
  const signal = new AbortController().signal
  return Promise.all(
    files.map(async ({ name, body }) => {
      const upload = await sendUpload({ name, body, source: 'file' }, () => undefined, signal)
      return { id: upload.id, token: tokenFor(name) }
    }),
  )
}

const send: ModAgents['send'] = async (agent, prompt, files = []) => {
  const attachments = files.length === 0 ? [] : await staged(files)
  await apiPost(`${agentPath(agent)}/messages`, { prompt, attachments })
}

/** The working folder when the agent may write there, else its workspace folder. */
async function writableRoot(agent: string): Promise<string> {
  const roots = await apiGet<FileRoot[]>(filesPath(agent, 'roots'))
  const usable = (id: string) => roots.some((root) => root.id === id && root.exists && root.writable)
  if (usable('cwd')) {
    return 'cwd'
  }
  if (usable('workspace')) {
    return 'workspace'
  }
  throw new Error('This agent has no folder Seti may write to')
}

const createFile: ModAgents['createFile'] = async (agent, path, text) => {
  const root = await writableRoot(agent)
  try {
    await apiPut(`${agentPath(agent)}/files/text`, { root, path, text, base_hash: null })
  } catch (e) {
    if (e instanceof RequestError && e.status === 409) {
      return null
    }
    throw e
  }
  return { agent, root, path }
}

const openFile = ({ agent, root, path }: ModFilePlace) => {
  openInTask(agent, { root, path, type: 'file' })
}

/** How a mod's UI half sends files to agents and makes and opens files in their folders. */
export const AGENT_FILES = { send, createFile, openFile } satisfies Pick<ModAgents, 'send' | 'createFile' | 'openFile'>
