import fs from 'node:fs'
import path from 'node:path'
import { projectSlug } from './sandbox-mounts.js'

/** Moves a session's transcript to the project folder of `cwd`, the one a sandbox mounts. */
export function moveSessionTo(claudeHome: string, sessionId: string, cwd: string): void {
  const projects = path.join(claudeHome, 'projects')
  const target = path.join(projects, projectSlug(cwd))
  const file = `${sessionId}.jsonl`
  if (fs.existsSync(path.join(target, file)) || !fs.existsSync(projects)) {
    return
  }
  const source = fs
    .readdirSync(projects, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(projects, entry.name))
    .find((dir) => fs.existsSync(path.join(dir, file)))
  if (source === undefined) {
    return
  }
  fs.mkdirSync(target, { recursive: true, mode: 0o700 })
  fs.renameSync(path.join(source, file), path.join(target, file))
  const subagents = path.join(source, sessionId)
  if (fs.existsSync(subagents) && !fs.existsSync(path.join(target, sessionId))) {
    fs.renameSync(subagents, path.join(target, sessionId))
  }
}

/** The session's transcript under the project folder of `cwd`, else under any; null when none. */
export function transcriptOf(claudeHome: string, sessionId: string, cwd: string): string | null {
  const projects = path.join(claudeHome, 'projects')
  const file = `${sessionId}.jsonl`
  const own = path.join(projects, projectSlug(cwd), file)
  if (fs.existsSync(own) || !fs.existsSync(projects)) {
    return fs.existsSync(own) ? own : null
  }
  const found = fs
    .readdirSync(projects, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(projects, entry.name, file))
    .find((candidate) => fs.existsSync(candidate))
  return found ?? null
}

/**
 * Whether Claude Code's sessions folder is there but holds no transcript of the session under the
 * project folder of `cwd`, where its start looks once `moveSessionTo` ran.
 */
export function sessionFileMissing(claudeHome: string, sessionId: string, cwd: string): boolean {
  const projects = path.join(claudeHome, 'projects')
  return fs.existsSync(projects) && !fs.existsSync(path.join(projects, projectSlug(cwd), `${sessionId}.jsonl`))
}
