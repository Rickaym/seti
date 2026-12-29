import fs from 'node:fs'
import path from 'node:path'
import { CODEX_SETTINGS_DEFAULTS, DEFAULT_PROFILE_ID } from '@seti/shared'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { asAgent } from './access.js'
import { limitAgents } from './account-limits-sources.js'
import { createApp } from './app.js'
import { accountToken, beginCodexLogin, readCodexLimits, signingIn } from './codex-account.js'
import { codexLimits, codexUsage } from './codex-limits.js'
import { activeCodexLogin, changeLogin, loginNames } from './codex-logins.js'
import { codexStatus, requireRuntime } from './codex-status.js'
import { SETI_HOME } from './config.js'
import { tasks } from './db.js'
import { setProfileLogin } from './profile-logins.js'
import { proxyGrant } from './proxy-grant.js'
import { codexSettings } from './store/codex-settings.js'
import { profiles } from './store/credentials.js'
import { secretRows } from './store/secrets.js'
import { sandboxEnv } from './task-sandbox.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

const fake = path.join(SETI_HOME, 'fake-app-server')
vi.mock('./codex-install.js', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  copyState: async () => Promise.resolve({ state: 'ready', program: fake }),
}))
const rotated = `test.${Buffer.from(JSON.stringify({ exp: 4102444800 })).toString('base64url')}.test`
const script = `#!${process.execPath}
const fs=require('node:fs')
require('node:fs').mkdirSync('.tmp/clone',{recursive:true})
require('node:child_process').spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{cwd:'.tmp/clone',stdio:'ignore'}).unref()
let token=''
const emit=value=>console.log(JSON.stringify(value))
const save=token=>fs.writeFileSync('auth.json',JSON.stringify({tokens:{access_token:token,account_id:'test-account',refresh_token:'private-refresh'}}))
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
 const {id,method,params}=JSON.parse(line)
 if(method==='initialize')emit({id,result:{}})
 if(method==='account/login/start' && params.type==='chatgptDeviceCode'){
   emit({id,result:{type:params.type,loginId:'login',verificationUrl:'https://auth.openai.com/codex/device',userCode:'TEST-CODE'}})
   save('expired')
   emit({method:'account/login/completed',params:{loginId:'login',success:true}})
 }
 if(method==='account/login/start' && params.type==='chatgptAuthTokens'){token=params.accessToken;emit({id,result:{type:params.type}})}
 if(method==='account/rateLimits/read' && token==='refused')emit({id,error:{code:-1,message:'refused'}})
 else if(method==='account/rateLimits/read' && token!=='silent')emit({id,result:{rateLimits:{planType:'plus',primary:{windowDurationMins:300,usedPercent:42,resetsAt:1800000000}}}})
 if(method==='getAuthStatus' && params.refreshToken){
   save('${rotated}')
   emit({id,result:{authMethod:'chatgpt'}})
 }
})
`
const accountDir = path.join(SETI_HOME, 'codex-account')
const { sendRaw } = userApi(createApp(), { prefix: '/api/runtimes/codex/' })

describe('ChatGPT sign-in for Codex', () => {
  it('refuses delegated sign-in and account changes', async () => {
    for (const route of ['login', 'cancel', 'logins/any/select', 'logins/any/remove', 'logins/any/rename']) {
      expect((await sendRaw('POST', route, { name: 'Work' }, EA_AUTH)).status).toBe(403)
    }
    await expect(
      asAgent({ id: 'agent', title: 'Agent', seti_control: 'full' }, async () => beginCodexLogin('Test')),
    ).rejects.toThrow()
  })
  it('keeps named logins sealed, refreshes on the host and grants only the selected account', async () => {
    fs.mkdirSync(SETI_HOME, { recursive: true })
    fs.writeFileSync(fake, script, { mode: 0o700 })
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true })
    const response = await sendRaw('POST', 'login', { name: 'Work' })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ data: { userCode: 'TEST-CODE' } })
    await vi.waitFor(() => {
      expect(signingIn()).toBe(false)
    })
    const status = await codexStatus()
    expect(status).toMatchObject({ state: 'ready', account: 'connected', logins: [{ name: 'Work' }], keyed: [] })
    expect(JSON.stringify(status)).not.toContain('private-refresh')
    const id = status.activeLogin ?? ''
    expect(id).not.toBe('')
    await requireRuntime('codex', DEFAULT_PROFILE_ID)
    await expect(requireRuntime('codex', 'other')).rejects.toThrow('assign a saved ChatGPT login')
    expect(await accountToken('other', id)).toBeNull()
    expect((await accountToken(DEFAULT_PROFILE_ID, id))?.access_token).toBe(rotated)
    expect(JSON.stringify(await secretRows.withPrefix('codex_login:'))).not.toContain(rotated)
    const limits = await codexLimits(true)
    expect(limits).toMatchObject([
      {
        login_id: id,
        detail: 'Plus',
        windows: [{ label: '5h', utilization: 42, resets_at: '2027-01-15T08:00:00.000Z' }],
      },
    ])
    expect(JSON.stringify(limits)).not.toContain(rotated)
    expect(fs.readdirSync(accountDir)).toEqual([])
    await tasks.insert({
      id: 'codex-login',
      title: 'Test',
      repo_id: null,
      cwd: SETI_HOME,
      worktree: false,
      pr_urls: [],
      runtime: 'codex',
    })
    const task = await tasks.get('codex-login')
    if (task === undefined) {
      throw new Error('Missing test task')
    }
    const { grant } = await proxyGrant(task)
    expect(grant.codexAccount).toBe(id)
    expect((await proxyGrant(task, 'claude')).grant.codexAccount).toBeUndefined()
    const env = sandboxEnv({}, '/home/me', { github: false, connectors: false, codex: { account: id, modelKey: null } })
    expect(env.SETI_CODEX_ACCOUNT_URL).toBe('http://127.0.0.1:3128/codex')
    expect(JSON.stringify({ env, grant })).not.toContain(rotated)
    await beginCodexLogin('Personal')
    await vi.waitFor(() => {
      expect(signingIn()).toBe(false)
    })
    const other = await activeCodexLogin(DEFAULT_PROFILE_ID)
    expect(other).not.toBe(id)
    expect(grant.codexAccount).toBe(id)
    const qa = await profiles.create('QA Agent')
    await setProfileLogin(qa.id, { runtime: 'codex', id })
    await tasks.insert({
      id: 'qa-login',
      title: 'QA',
      repo_id: null,
      cwd: SETI_HOME,
      worktree: false,
      pr_urls: [],
      runtime: 'codex',
      profile_id: qa.id,
    })
    expect(
      await limitAgents(
        null,
        null,
        limits.map((row) => ({ ...row, in_use: false })),
      ),
    ).toContainEqual({ id: 'qa-login', title: 'QA', account: `chatgpt:${id}` })
    await requireRuntime('codex', qa.id)
    expect((await proxyGrant({ ...task, profile_id: qa.id })).grant.codexAccount).toBe(id)
    expect((await accountToken(qa.id, id))?.access_token).toBe(rotated)
    expect(await accountToken(qa.id, other ?? '')).toBeNull()
    await expect(changeLogin(id, 'remove')).rejects.toThrow('credential profiles')
    await setProfileLogin(qa.id, { runtime: 'codex', id: null })
    expect(await accountToken(qa.id, id)).toBeNull()
    await expect(requireRuntime('codex', qa.id)).rejects.toThrow()
    await changeLogin(id, 'select')
    await changeLogin(id, 'rename', 'Office')
    expect(await loginNames()).toContainEqual({ id, name: 'Office' })
    expect(await activeCodexLogin(DEFAULT_PROFILE_ID)).toBe(id)
    await changeLogin(id, 'remove')
    expect(await accountToken(DEFAULT_PROFILE_ID, id)).toBeNull()
    expect((await codexStatus()).state).toBe('no_key')
  })
})

describe('the temporary home of a limits read, while a process Codex started still works in it', () => {
  const read = async (token: string) => readCodexLimits({ access_token: token, account_id: 'test-account' })
  beforeAll(async () => {
    fs.mkdirSync(SETI_HOME, { recursive: true })
    fs.writeFileSync(fake, script, { mode: 0o700 })
    await codexSettings.set({ ...CODEX_SETTINGS_DEFAULTS, enabled: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('is gone when the read succeeds', async () => {
    await expect(read('good')).resolves.toMatchObject({ rateLimits: { planType: 'plus' } })
    expect(fs.readdirSync(accountDir)).toEqual([])
  })

  it('is gone when the provider refuses the read', async () => {
    await expect(read('refused')).rejects.toThrow('refused')
    expect(fs.readdirSync(accountDir)).toEqual([])
  })

  it('is gone when the read times out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    const reading = expect(read('silent')).rejects.toThrow('Codex sign-in failed')
    await vi.waitFor(() => {
      expect(fs.readdirSync(accountDir).some((name) => fs.existsSync(path.join(accountDir, name, '.tmp/clone')))).toBe(
        true,
      )
    })
    await vi.advanceTimersByTimeAsync(30_000)
    await reading
    expect(fs.readdirSync(accountDir)).toEqual([])
  })
})

it('keeps weekly and additional quotas without duplicating the summary', () => {
  const primary = { usedPercent: 12, windowDurationMins: 10080, resetsAt: null }
  const { windows } = codexUsage({
    rateLimits: { primary },
    rateLimitsByLimitId: { codex: { primary }, review: { secondary: { usedPercent: 0, windowDurationMins: 60 } } },
  })
  expect(windows).toMatchObject([
    { label: 'Weekly', utilization: 12, resets_at: null },
    { label: 'review 1h', utilization: 0 },
  ])
})
