import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'
import { CHANGELOG_LIMIT_MAX, MOD_API_VERSION } from '@seti/shared'
import { readCommits } from '../commits.js'
import { git } from '../git.js'
import { HISTORY_FILE, RELEASE_FILE, releaseHistory, releaseInfo } from '../release-install.js'
import { MIGRATIONS } from '../store/schema.js'
import { productVersion } from './plan.js'

/** What the archive takes from the commit: what an install runs, nothing for development. */
const TRACKED = [
  'CHANGELOG.md',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.npmrc',
  '.nvmrc',
  'tsconfig.base.json',
  'server',
  'shared',
  'packages',
  'mods',
  'ea',
  'deploy',
  'docs',
  'scripts/install.sh',
  'scripts/install-steps.sh',
  'scripts/release.sh',
  'scripts/seti',
  'scripts/upgrade.sh',
  'scripts/upgrade-unit.sh',
  'scripts/start.sh',
  'scripts/lib.sh',
]
const LEFT_OUT = [
  ':(exclude,glob)**/*.test.ts',
  ':(exclude,glob)**/*.test.tsx',
  ':(exclude,glob)**/test-*.ts',
  ':(exclude,glob)**/fake-*.ts',
  ':(exclude,glob)**/vitest.config.ts',
  ':(exclude)ea/tests',
  ':(exclude)ea/pilot',
  ':(exclude)deploy/demo',
]
/** Built output that the commit does not hold. */
const BUILT = ['ui/dist']

/** The archive and the SHA256SUMS of everything a release attaches: it and install.sh. */
export interface ReleaseArchive {
  archive: string
  sums: string
}

async function run(command: string, args: string[], options: { cwd: string; stdout?: number }): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, stdio: ['ignore', options.stdout ?? 'inherit', 'inherit'] })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(`${command} ${args[0] ?? ''} exited with ${String(code)}`))
      }
    })
  })
}

/** The repository URL the root package.json names, without its .git. */
function repository(root: string): string {
  const parsed: unknown = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const field: unknown = typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, 'repository') : null
  const url: unknown = typeof field === 'object' && field !== null ? Reflect.get(field, 'url') : null
  if (typeof url !== 'string') {
    throw new Error('The root package.json names no repository url')
  }
  return url.replace(/\.git$/, '')
}

const TRAILER = /^[A-Za-z-]+-by: /

/** A commit body without its sign-off and co-author lines or any email address in it. */
function withoutPeople(body: string): string {
  const kept = body.split('\n').filter((line) => !TRAILER.test(line.trim()))
  const isEmail = (word: string) => word.includes('@') && word.indexOf('.', word.indexOf('@')) > 0
  return kept
    .join('\n')
    .split(/(\s+)/)
    .filter((word) => !isEmail(word))
    .join('')
    .trim()
}

async function writeMetadata(root: string, dir: string, commit: string, date: string): Promise<void> {
  const info = releaseInfo.parse({
    version: productVersion(root),
    commit,
    date,
    modApi: MOD_API_VERSION,
    schema: Math.max(...MIGRATIONS.map((migration) => migration.version)),
    repository: repository(root),
  })
  const commits = await readCommits(root, commit, CHANGELOG_LIMIT_MAX + 1)
  const history = releaseHistory.parse({
    entries: commits.map((entry) => ({ ...entry, body: withoutPeople(entry.body) })),
  })
  fs.writeFileSync(path.join(dir, RELEASE_FILE), `${JSON.stringify(info, null, 2)}\n`)
  fs.writeFileSync(path.join(dir, HISTORY_FILE), `${JSON.stringify(history)}\n`)
}

function sha256(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/**
 * Builds `seti-<version>.tar.gz` and `SHA256SUMS` in `out` from HEAD and the built UI. Every
 * entry has the commit's time and owner 0, in a fixed order, so one commit gives one archive.
 */
export async function buildArchive(root: string, out: string): Promise<ReleaseArchive> {
  for (const built of BUILT) {
    if (!fs.existsSync(path.join(root, built, 'index.html'))) {
      throw new Error(`${built} is missing; run pnpm build first`)
    }
  }
  const version = productVersion(root)
  const name = `seti-${version}`
  const [commit = '', date = '', epoch = ''] = (await git(root, 'log', '-1', '--format=%H%n%cI%n%ct', 'HEAD')).split(
    '\n',
  )
  fs.mkdirSync(out, { recursive: true })
  const tar = path.join(out, `${name}.tar`)
  const meta = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-release-'))
  try {
    await writeMetadata(root, meta, commit, date)
    const prefix = `--prefix=${name}/`
    const fd = fs.openSync(tar, 'w')
    try {
      await run('git', ['archive', '--format=tar', prefix, commit, '--', ...TRACKED, ...LEFT_OUT], {
        cwd: root,
        stdout: fd,
      })
    } finally {
      fs.closeSync(fd)
    }
    const fixed = [`--mtime=@${epoch}`, '--sort=name', '--owner=0', '--group=0', '--numeric-owner']
    const mode = ['--mode=u+rw,go+r,go-w', '--format=gnu', `--transform=s,^,${name}/,`]
    const sources = ['-C', root, ...BUILT, '-C', meta, RELEASE_FILE, HISTORY_FILE]
    await run('tar', ['--append', `--file=${tar}`, ...fixed, ...mode, ...sources], { cwd: root })
  } finally {
    for (const file of [RELEASE_FILE, HISTORY_FILE]) {
      fs.rmSync(path.join(meta, file), { force: true })
    }
    fs.rmdirSync(meta)
  }
  const archive = path.join(out, `${name}.tar.gz`)
  await pipeline(fs.createReadStream(tar), createGzip({ level: 9 }), fs.createWriteStream(archive))
  fs.rmSync(tar)
  const installer = path.join(out, 'install.sh')
  const script = await git(root, 'show', `${commit}:scripts/install.sh`)
  fs.writeFileSync(installer, `${script}\n`, { mode: 0o755 })
  const sums = path.join(out, 'SHA256SUMS')
  const lines = [installer, archive].map((file) => `${sha256(file)}  ${path.basename(file)}\n`)
  fs.writeFileSync(sums, lines.join(''))
  return { archive, sums }
}
