import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CLAUDE_ALIASES, CODEX_MODELS, GEMINI_MODELS, passingRows } from '@seti/shared'
import { afterAll, expect, vi } from 'vitest'
import { dropDatabase } from './pg.js'
import { cloneTestDatabase } from './test-db.js'
import { markFile, runTag } from './test-leaks.js'

markFile(path.relative(path.dirname(import.meta.dirname), expect.getState().testPath ?? ''))

const root = fs.mkdtempSync(path.join(os.tmpdir(), `seti-test-${runTag()}-`))
process.env.SETI_HOME ??= path.join(root, 'seti')
process.env.SETI_CLAUDE_HOME ??= path.join(root, 'claude')
process.env.SETI_SCRATCH_ROOT ??= path.join(root, 'work')
process.env.SETI_SLICE_LOCKS ??= path.join(root, 'slice-locks')
/** Task sessions ask gh for a token; tests must never get the developer's. */
process.env.GH_CONFIG_DIR = path.join(root, 'gh')
delete process.env.GH_TOKEN
delete process.env.GITHUB_TOKEN
/** STS lookups in tests find no credentials rather than this machine's instance role. */
process.env.AWS_EC2_METADATA_DISABLED = 'true'
/** Agents run without systemd scopes; the scope tests start their own. */
process.env.SETI_MEMORY_SCOPES = 'off'
/** Tests never read the host's Docker daemon; the Docker tests start a fake one. */
process.env.SETI_DOCKER_SOCKET = 'off'
/** Unit tests run scripted models, so their proof file proves every model those stand in for. */
const proof = path.join(root, 'proof.json')
const proven = [
  ...CLAUDE_ALIASES.map((model) => passingRows('claude', model)),
  ...CODEX_MODELS.map((model) => passingRows('codex', model)),
  ...GEMINI_MODELS.map((model) => passingRows('gemini', model)),
]
fs.writeFileSync(proof, JSON.stringify({ rows: proven.flat() }))
process.env.SETI_PROOF_FILE ??= proof
/** Every disk reads as one with room; the disk floor tests write their own readings here. */
process.env.SETI_TEST_DISK_FILE ??= path.join(root, 'disk.json')
fs.writeFileSync(process.env.SETI_TEST_DISK_FILE, JSON.stringify({ free: 500 * 1024 ** 3, total: 1024 ** 4 }))
/** The host reads as one with memory to spare; the memory floor tests write their own readings. */
process.env.SETI_TEST_MEMORY_FILE ??= path.join(root, 'memory.json')
fs.writeFileSync(
  process.env.SETI_TEST_MEMORY_FILE,
  JSON.stringify({ available: 48 * 1024 ** 3, total: 64 * 1024 ** 3 }),
)
/** An ephemeral range clear of CI's database, which a service container may map to such a port. */
process.env.SETI_TEST_PORT_RANGE ??= '65000 65001'
/** No cloud metadata address answers; the Host network tests name one of their own. */
process.env.SETI_TEST_METADATA ??= ''
/** The sample mod joins the mod host, off until a test turns it on. */
process.env.SETI_TEST_MODS ??= '1'
/** Seti's judge never reaches a model; the judge's own tests give it a fake. */
process.env.SETI_TEST_JUDGE ??= 'off'

/** Waits default to 10 s instead of 1 s: the suite shares a busy host with agents and CI. */
const waitFor = vi.waitFor.bind(vi)
vi.waitFor = async (callback, options) =>
  waitFor(callback, typeof options === 'number' ? options : { timeout: 10_000, ...options })

/** Each test file gets its own database, cloned from the migrated template. */
const databaseUrl = await cloneTestDatabase()
process.env.SETI_DATABASE_URL = databaseUrl
/** Caching stays out of unit tests; the Redis tests turn it on for themselves. */
process.env.SETI_REDIS_URL = 'off'

afterAll(async () => {
  const { shutdown } = await import('./background.js')
  await shutdown()
  const { closeDatabase } = await import('./db.js')
  const { clearCache, closeRedis } = await import('./redis.js')
  await clearCache()
  await Promise.all([closeDatabase(), closeRedis()])
  await dropDatabase(databaseUrl)
  fs.rmSync(root, { recursive: true, force: true })
})
