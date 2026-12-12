import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { CanaryTrigger, LaunchCanary } from '@seti/shared'

/** Seti's port and the user's local token file, from SETI_HOME/seti.env like the service reads. */
function localSettings(): { port: number; tokenFile: string } {
  const home = process.env.SETI_HOME ?? path.join(os.homedir(), '.seti')
  const envFile = path.join(home, 'seti.env')
  if (fs.existsSync(envFile)) {
    process.loadEnvFile(envFile)
  }
  const tokenFile =
    process.env.SETI_TOKEN_FILE ??
    path.join(process.env.SETI_CREDENTIALS_DIR ?? path.join(home, 'credentials'), 'local-token-user')
  return { port: Number(process.env.SETI_PORT ?? '3006'), tokenFile }
}

/** One call to the running Seti on loopback with the user's local token; its data or a throw. */
export async function callSeti<T>(method: 'GET' | 'POST', route: string, payload: object = {}): Promise<T> {
  const { port, tokenFile } = localSettings()
  const token = fs.readFileSync(tokenFile, 'utf8').trim()
  const body = method === 'POST' ? JSON.stringify(payload) : null
  const headers = {
    Authorization: `Bearer ${token}`,
    Host: `seti.localhost:${String(port)}`,
    ...(body === null ? {} : { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) }),
  }
  const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
    const options = { host: '127.0.0.1', port, method, path: `/api${route}`, headers }
    const request = http.request(options, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') })
      })
    })
    request.on('error', reject)
    request.end(body ?? undefined)
  })
  const parsed = JSON.parse(answer.text) as { data?: T; error?: { detail?: string } }
  if (answer.status !== 200 || parsed.data === undefined) {
    throw new Error(`Seti answered ${String(answer.status)}: ${parsed.error?.detail ?? answer.text}`)
  }
  return parsed.data
}

/** Runs the launch canary in the running Seti and prints its line and each failed launch. */
export async function sayCanary(
  trigger: CanaryTrigger,
  taskIds: readonly string[],
  say: (line: string) => void,
): Promise<LaunchCanary> {
  const canary = await callSeti<LaunchCanary>('POST', '/system/canary', { trigger, task_ids: taskIds })
  say(canary.line)
  for (const launch of canary.launches.filter((each) => each.problem !== null)) {
    say(`  ${launch.task_id} "${launch.title}": ${launch.problem ?? ''}`)
  }
  return canary
}
