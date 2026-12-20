import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'
import { codexToolServers } from './codex-tool-servers.js'
import { SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { bearerTargets } from './mcp-bearers.js'
import { readHostConfig } from './mcp-borrowed.js'
import { proxyGrant } from './proxy-grant.js'
import { sandboxClaudeJson } from './sandbox-claude-json.js'
import { hostClaudeJson } from './sandbox-mcp.js'
import { secretAnswers } from './secret-asks.js'
import { taskMcpChoices } from './store/mcp.js'

const id = 'explicit-mcp'
const url = 'https://tools.example.test/mcp'
const pins = path.join(SETI_HOME, 'mcp-bearers.json')
const endpoint = { type: 'http', url }
const write = (address: string, token: string) => {
  const tools = { ...endpoint, url: address, headers: { Authorization: `Bearer ${token}` } }
  fs.mkdirSync(path.dirname(hostClaudeJson()), { recursive: true })
  fs.writeFileSync(hostClaudeJson(), JSON.stringify({ mcpServers: { tools } }))
}
const mint = async (target: string) => secretAnswers['secret.mint'](id, { kind: 'mcp', url: target })

it('proxies only an explicitly selected and pinned user server and keeps its bearer out of both runtimes', async () => {
  await tasks.insert({ id, title: 'MCP', cwd: '/tmp', repo_id: null, worktree: false, pr_urls: [] })
  const task = await tasks.get(id)
  if (task === undefined) {
    throw new Error('Missing test task')
  }
  write(url, 'test-value')
  await taskMcpChoices.set(id, { tools: true })
  expect(await bearerTargets(id)).toEqual([])
  fs.writeFileSync(pins, JSON.stringify({ tools: url }))
  await taskMcpChoices.set(id, {})
  expect(await bearerTargets(id)).toEqual([])
  await taskMcpChoices.set(id, { tools: true })
  for (const runtime of ['claude', 'codex'] as const) {
    const { grant, denied } = await proxyGrant(task, runtime)
    expect(grant.mcp).toContain('tools.example.test:443')
    expect(grant.caHosts).toContain('tools.example.test')
    expect(JSON.stringify(grant)).not.toContain('test-value')
    if (runtime === 'codex') {
      expect((await codexToolServers(task, grant, denied)).servers).toEqual([{ name: 'tools', transport: 'http', url }])
    } else {
      const file = path.join(SETI_HOME, 'sandbox.json')
      sandboxClaudeJson(readHostConfig(), file, { signedIn: new Set(grant.mcpBearers), projects: [] })
      expect(readHostConfig(file).mcpServers).toEqual({ tools: endpoint })
    }
  }
  expect(await mint(url)).toEqual({ token: 'test-value' })
  for (const target of [
    `${url}/other`,
    `${url}?x=1`,
    url.replace('.test', '.test.evil'),
    url.replace('https', 'http'),
  ]) {
    expect(await mint(target)).toEqual({ token: null })
  }
  write(url, 'rotated')
  expect(await mint(url)).toEqual({ token: 'rotated' })
  write(`${url}/new`, 'rotated')
  expect(await bearerTargets(id)).toEqual([])
  for (const invalid of [
    'http://tools.example.test/mcp',
    `${url}?a=1`,
    `${url}#x`,
    'https://tools.example.test:8080/mcp',
  ]) {
    write(invalid, 'rotated')
    fs.writeFileSync(pins, JSON.stringify({ tools: invalid }))
    expect(await bearerTargets(id)).toEqual([])
  }
  fs.writeFileSync(pins, JSON.stringify({ tools: url }))
  write(url, 'rotated')
  await taskMcpChoices.set(id, { tools: false })
  expect(await mint(url)).toEqual({ token: null })
})
