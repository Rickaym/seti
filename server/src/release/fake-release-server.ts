import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { compareVersions } from './version.js'

/**
 * Serves release folders the way GitHub serves releases, for tests of the installer and upgrades:
 * `<root>/v1.2.3/<file>` answers `/<owner>/<repo>/releases/download/v1.2.3/<file>`, the newest
 * folder is `releases/latest`, and `CHANGELOG.md` in a folder is the file at that tag.
 */
export interface FakeReleaseServer {
  /** The repository URL to give the installer as SETI_REPO, without .git. */
  repo: string
  close: () => Promise<void>
}

const TAG = /^v\d+\.\d+\.\d+$/
const FILE = /^[A-Za-z0-9._-]+$/

function newest(root: string): string | null {
  const tags = fs.readdirSync(root).filter((name) => TAG.test(name))
  return tags.toSorted((a, b) => compareVersions(a.slice(1), b.slice(1))).at(-1) ?? null
}

/** The release folder and file a request names, or null when it names none. */
function fileOf(root: string, rest: string[]): string | null {
  const latest = newest(root) ?? ''
  const [tag, name] = ((): [string, string] => {
    if (rest[0] === 'releases' && rest[1] === 'latest' && rest[2] === 'download') {
      return [latest, rest[3] ?? '']
    }
    if (rest[0] === 'releases' && rest[1] === 'download') {
      return [rest[2] ?? '', rest[3] ?? '']
    }
    return rest[0] === 'raw' ? [rest[1] ?? '', rest[2] ?? ''] : ['', '']
  })()
  const target = path.join(root, tag, name)
  return TAG.test(tag) && FILE.test(name) && fs.existsSync(target) ? target : null
}

function answer(root: string, url: string, res: http.ServerResponse): void {
  const [owner = '', repo = '', ...rest] = url.split('/').filter((part) => part !== '')
  if (rest.join('/') === 'releases/latest') {
    const latest = newest(root)
    const where = latest === null ? 'releases' : `releases/tag/${latest}`
    res.writeHead(302, { location: `/${owner}/${repo}/${where}` })
    res.end()
    return
  }
  const file = fileOf(root, rest)
  if (file !== null) {
    res.writeHead(200, { 'content-type': 'application/octet-stream' })
    res.end(fs.readFileSync(file))
    return
  }
  res.writeHead(rest[0] === 'releases' && (rest[1] === 'tag' || rest.length === 1) ? 200 : 404)
  res.end()
}

/** Starts the server on a free loopback port. */
export async function startFakeReleaseServer(root: string, port = 0): Promise<FakeReleaseServer> {
  const server = http.createServer((req, res) => {
    answer(root, new URL(req.url ?? '/', 'http://localhost').pathname, res)
  })
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve))
  const address = server.address()
  const bound = typeof address === 'object' && address !== null ? address.port : port
  return {
    repo: `http://127.0.0.1:${String(bound)}/owner/seti`,
    close: async () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve()
        })
      }),
  }
}
