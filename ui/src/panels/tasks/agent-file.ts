import { AGENT_FILE_SUFFIX, isRecord, type Task } from '@seti/shared'
import { apiPost, RequestError, SIGN_IN_REQUIRED, streamUrl } from '@/api'
import { sendUpload } from '@/lib/upload-request'

/** The file name the server gave the download, else one from the agent's id. */
function savedName(res: Response, taskId: string): string {
  const named = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1]
  return named ?? `${taskId}${AGENT_FILE_SUFFIX}`
}

async function failure(res: Response): Promise<RequestError> {
  if (res.status === 401) {
    window.dispatchEvent(new Event(SIGN_IN_REQUIRED))
  }
  const body: unknown = await res.json().catch(() => null)
  const detail = isRecord(body) && isRecord(body.error) ? body.error.detail : null
  return new RequestError(res.status, typeof detail === 'string' ? detail : `Export failed (${String(res.status)})`)
}

/** Downloads the agent as one agent file another Seti can load. */
export async function downloadAgentFile(taskId: string): Promise<void> {
  const res = await fetch(streamUrl(`/tasks/${encodeURIComponent(taskId)}/export`))
  if (!res.ok) {
    throw await failure(res)
  }
  const url = URL.createObjectURL(await res.blob())
  try {
    const link = document.createElement('a')
    link.href = url
    link.download = savedName(res, taskId)
    document.body.append(link)
    link.click()
    link.remove()
  } finally {
    setTimeout(() => {
      URL.revokeObjectURL(url)
    }, 60_000)
  }
}

/** Sends an agent file to the server and loads it as a new agent. */
export async function loadAgentFile(file: File, workspaceId: string | null, signal: AbortSignal): Promise<Task> {
  const staged = await sendUpload({ name: file.name, body: file, source: 'file' }, () => undefined, signal)
  return apiPost<Task>('/sessions/import-file', {
    upload_id: staged.id,
    ...(workspaceId === null ? {} : { workspace_id: workspaceId }),
  })
}
