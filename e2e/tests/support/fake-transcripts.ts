import fs from 'node:fs'
import path from 'node:path'

/** Keeps a session's transcript where Claude Code does, so a later resume finds it. */
export function saveTranscript(cwd: string | undefined, session: string): void {
  const home = process.env.SETI_CLAUDE_HOME ?? ''
  if (home === '' || cwd === undefined) {
    return
  }
  const folder = path.join(home, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
  fs.mkdirSync(folder, { recursive: true })
  fs.appendFileSync(path.join(folder, `${session}.jsonl`), `${JSON.stringify({ type: 'system' })}\n`)
}
