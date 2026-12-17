import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildArchive } from './archive.js'
import { type FakeReleaseServer, startFakeReleaseServer } from './fake-release-server.js'
import { releasesToRemove } from './prune.js'
import { seedReleaseRepo } from './test-release-repo.js'

const INSTALLER = path.resolve(import.meta.dirname, '../../../scripts/install.sh')

let releases: string
let server: FakeReleaseServer
let empty: FakeReleaseServer

beforeAll(async () => {
  releases = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-releases-'))
  const repo = seedReleaseRepo()
  const folder = path.join(releases, 'v0.3.0')
  await buildArchive(repo, folder)
  server = await startFakeReleaseServer(releases)
  empty = await startFakeReleaseServer(fs.mkdtempSync(path.join(os.tmpdir(), 'seti-no-releases-')))
})

afterAll(async () => {
  await Promise.all([server.close(), empty.close()])
})

interface Run {
  status: number | null
  stdout: string
  stderr: string
  dir: string
}

interface InstallOptions {
  repo?: string
  piped?: boolean
  home?: string
  /** The file Update asks install.sh to record its check of the download in. */
  verified?: string
}

/** Runs the installer as a file, or piped into bash as `curl | bash` does when `piped`. */
async function install(args: string[], options: InstallOptions = {}): Promise<Run> {
  const home = options.home ?? fs.mkdtempSync(path.join(os.tmpdir(), 'seti-install-home-'))
  const dir = path.join(home, 'seti')
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    SETI_DIR: dir,
    SETI_REPO: `${options.repo ?? server.repo}.git`,
    NO_COLOR: '1',
    ...(options.verified === undefined ? {} : { SETI_UPGRADE_VERIFIED: options.verified }),
  }
  const piped = options.piped === true
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the bash on PATH
  const child = spawn('bash', piped ? ['-s', '--', ...args] : [INSTALLER, ...args], { env })
  // A script that exits on a bad option before it reads its input closes the pipe; that is fine.
  child.stdin.on('error', () => undefined)
  child.stdin.end(piped ? fs.readFileSync(INSTALLER) : '')
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()))
  const status = await new Promise<number | null>((resolve) => child.on('close', resolve))
  return { status, stdout, stderr, dir }
}

describe('install.sh', () => {
  it('downloads, verifies and unpacks a release beside the others', async () => {
    const { status, stdout, stderr, dir } = await install(['--download-only', '--version', '0.3.0'])
    expect(stderr).toContain(
      'Verified by checksum only: the release is not on GitHub, so the build attestation was not checked.',
    )
    expect(status).toBe(0)
    const tree = path.join(dir, 'releases', 'seti-0.3.0')
    expect(stdout.trim()).toBe(tree)
    expect(fs.existsSync(path.join(tree, 'release.json'))).toBe(true)
    expect(fs.readdirSync(path.join(dir, 'releases')).sort((a, b) => a.localeCompare(b))).toEqual([
      '.download',
      'seti-0.3.0',
    ])
    expect(fs.readdirSync(path.join(dir, 'releases', '.download'))).toEqual([])
  })

  it('records how it checked the download only in the file Update names', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'seti-install-home-'))
    const verified = path.join(home, 'verified')
    expect((await install(['--download-only', '--version', '0.3.0'], { home })).status).toBe(0)
    expect(fs.existsSync(verified)).toBe(false)
    fs.rmSync(path.join(home, 'seti'), { recursive: true })
    expect((await install(['--download-only', '--version', '0.3.0'], { home, verified })).status).toBe(0)
    expect(fs.readFileSync(verified, 'utf8')).toBe('checksum\n')
    expect(fs.statSync(verified).mode & 0o777).toBe(0o600)
    const again = await install(['--download-only', '--version', '0.3.0'], { home, verified })
    expect(again.stderr).toContain('is unpacked already')
    expect(fs.readFileSync(verified, 'utf8')).toBe('earlier\n')
  })

  it('refuses an archive that does not match its SHA256SUMS and unpacks nothing', async () => {
    const sums = path.join(releases, 'v0.3.0', 'SHA256SUMS')
    const good = fs.readFileSync(sums, 'utf8')
    fs.writeFileSync(sums, `${'0'.repeat(64)}  seti-0.3.0.tar.gz\n`)
    try {
      const { status, stderr, dir } = await install(['--download-only', '--version', '0.3.0'])
      expect(status).toBe(1)
      expect(stderr).toContain('does not match its SHA256SUMS')
      expect(fs.existsSync(path.join(dir, 'releases', 'seti-0.3.0'))).toBe(false)
    } finally {
      fs.writeFileSync(sums, good)
    }
  })

  it('plans the latest release when piped into bash, and changes nothing on a dry run', async () => {
    const { status, stderr, dir } = await install(['--dry-run', '--with-ea'], { piped: true })
    expect(status).toBe(0)
    expect(stderr).toContain(`Will    install Seti 0.3.0 from ${server.repo}/releases into ${dir}`)
    expect(stderr).toContain('With    --dry-run --with-ea')
    expect(fs.existsSync(dir)).toBe(false)
  })

  it('installs from main when no release is published yet', async () => {
    const { status, stderr } = await install(['--dry-run'], { piped: true, repo: empty.repo })
    expect(status).toBe(0)
    expect(stderr).toContain('No Seti release is published yet, so this installs from the main branch.')
    expect(stderr).toContain(`Will    clone ${empty.repo}.git (main)`)
  })

  it('says what is wrong with an option', async () => {
    expect((await install(['--bogus'])).status).toBe(2)
    expect((await install(['--version', '1.2'])).stderr).toContain('--version takes a version such as 1.2.3')
    expect((await install(['--download-only'])).stderr).toContain('--download-only needs --version')
    expect((await install(['--channel', 'beta'])).stderr).toContain('--channel is release or main')
  })
})

describe('pruning releases', () => {
  it('keeps the newest three and the ones asked for, and drops leftover unpacks', () => {
    const names = ['seti-0.1.0', 'seti-0.10.0', 'seti-0.2.0', 'seti-0.9.1', 'seti-0.9.0', '.unpack.aB12', '.download']
    expect(releasesToRemove(names, ['seti-0.1.0']).sort((a, b) => a.localeCompare(b))).toEqual([
      '.unpack.aB12',
      'seti-0.2.0',
    ])
  })
})
