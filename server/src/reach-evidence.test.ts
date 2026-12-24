import type { AccessItem, GitHubOutcome, ReachedHost, Task, ToolCall } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import type { PathPlaces } from './reach-evidence-paths.js'
import { callFindings, EvidenceIndex, MAX_DAY_FINDINGS, NAME_CHARS, shownName, type Tally } from './reach-evidence.js'
import { movingItems, type MovingFacts } from './reach-moving.js'
import type { ToolCallRow } from './store/tool-call-rows.js'

const HOME = '/home/u'

const PLACES: PathPlaces = {
  home: HOME,
  seti: [`${HOME}/.seti`, `${HOME}/.seti/agents`, `${HOME}/.claude`],
  hidden: [`${HOME}/.ssh`, `${HOME}/.private-notes`],
  own: [`${HOME}/work/agent`, `${HOME}/.seti/agents/t1/rw`, `${HOME}/.seti/agents/t1/files`],
  readOnly: [`${HOME}/docs`],
}

const call = (fields: Partial<ToolCall>): ToolCall => ({ callId: 'c1', kind: 'other', name: 'X', input: {}, ...fields })
const shell = (command: string) => callFindings(call({ shell: { action: 'run', command } }), PLACES)
const read = (...paths: string[]) => callFindings(call({ read: { paths } }), PLACES)
const edit = (path: string) => callFindings(call({ edit: { changes: [{ path, op: 'update' }] } }), PLACES)
const found = (kind: string, name: string, write = false) => ({ kind, name, write })

describe('what a tool call used that the sandbox refuses or changes', () => {
  it('names a folder read or written outside its own, a file by its folder, at most a few deep', () => {
    expect(read(`${HOME}/projects/app/src/index.ts`)).toEqual([found('folder', `${HOME}/projects/app`)])
    expect(edit('/srv/data/x/y/z.json')).toEqual([found('folder', '/srv/data/x', true)])
    expect(shell(`rm -r ${HOME}/scratch/old`)).toEqual([found('folder', `${HOME}/scratch/old`, true)])
    expect(shell(`cp ${HOME}/a/b/c.txt ${HOME}/out/d/`)).toEqual([
      found('folder', `${HOME}/a/b`),
      found('folder', `${HOME}/out/d`, true),
    ])
    expect(shell(`echo hi > ${HOME}/logs/today.log`)).toEqual([found('folder', `${HOME}/logs`, true)])
  })

  it('leaves out its own folders, reads of a read-only one, system folders and dotfiles of the home', () => {
    expect(read(`${HOME}/work/agent/src/a.ts`, `${HOME}/docs/guide.md`, '/usr/lib/x.so', '/run/x')).toEqual([])
    expect(shell(`ls ${HOME}/.cache/pip`)).toEqual([])
    expect(edit(`${HOME}/docs/guide.md`)).toEqual([found('folder', `${HOME}/docs`, true)])
  })

  it('ignores a path it cannot know without running the line', () => {
    expect(shell('cat "$HOME/notes/x.txt"')).toEqual([])
    expect(shell('cat $(pwd)/x.txt; ls relative/dir')).toEqual([])
  })

  it("names each of the user's logins by what holds it", () => {
    expect(shell('cat ~/.ssh/id_ed25519')).toEqual([found('login', 'ssh_keys')])
    expect(read(`${HOME}/.aws/credentials`)).toEqual([found('login', 'aws')])
    expect(read(`${HOME}/.config/gh/hosts.yml`)).toEqual([found('login', 'gh')])
    expect(read(`${HOME}/.kube/config`)).toEqual([found('login', 'kubectl')])
    expect(read(`${HOME}/.npmrc`)).toEqual([found('login', 'registry')])
    expect(read(`${HOME}/.netrc`)).toEqual([found('login', 'secrets')])
    expect(read(`${HOME}/.private-notes/a`)).toEqual([found('login', 'secrets')])
    expect(shell('gh pr list')).toEqual([found('login', 'gh')])
    expect(shell('aws s3 ls')).toEqual([found('login', 'aws')])
    expect(shell('sudo gcloud auth list')).toEqual([found('login', 'gcloud')])
    expect(shell('az account show')).toEqual([found('login', 'az')])
    expect(shell('kubectl get pods')).toEqual([found('login', 'kubectl')])
  })

  it("names Seti's own data, which every sandbox hides", () => {
    expect(shell('cat ~/.seti/seti.env')).toEqual([found('seti', 'seti')])
    expect(read(`${HOME}/.claude/projects/x/memory.md`)).toEqual([found('seti', 'seti')])
  })

  it('names SSH hosts, and git over SSH to GitHub as a login', () => {
    expect(shell('ssh -i key deploy@db-1 uptime')).toEqual([found('ssh', 'db-1')])
    expect(shell('scp build.tgz ops@web-2.internal:/srv/')).toEqual([found('ssh', 'web-2.internal')])
    expect(shell('git clone git@github.com:acme/app.git')).toEqual([found('login', 'git_ssh')])
    expect(shell('git clone ssh://git@git.acme.test/app.git')).toEqual([found('ssh', 'git.acme.test')])
  })

  it("names this machine's Docker", () => {
    expect(shell('docker compose up -d')).toEqual([found('docker', 'docker')])
  })

  it('names a chosen TCP port it served', () => {
    expect(shell('python3 -m http.server 9000')).toEqual([found('listen', '9000')])
    expect(shell('npx vite --port 5174')).toEqual([found('listen', '5174')])
    expect(shell('uvicorn app:api')).toEqual([found('listen', '8000')])
    expect(shell('nc -l 7000')).toEqual([found('listen', '7000')])
  })

  it("names services on this machine by port, and other hosts' databases as not HTTP", () => {
    expect(shell('psql -d app -c "select 1"')).toEqual([found('service', '5432')])
    expect(shell('redis-cli -h 127.0.0.1 -p 6380 ping')).toEqual([found('service', '6380')])
    expect(shell('mysql -pSecret99 -h localhost app')).toEqual([found('service', '3306')])
    expect(shell('curl -s http://localhost:3000/health')).toEqual([found('service', '3000')])
    expect(shell('psql -h db.internal -d app')).toEqual([found('network', 'psql')])
  })

  it('names traffic that is not HTTP by its program', () => {
    expect(shell('sipp -sn uac 10.0.0.5')).toEqual([found('network', 'sipp')])
    expect(shell('dig example.com')).toEqual([found('network', 'dig')])
  })

  it('names web hosts with their port, from commands and fetches', () => {
    expect(shell('curl https://api.vendor.test/v1/items')).toEqual([found('host', 'api.vendor.test:443')])
    expect(shell('wget http://mirror.test:8080/f.tgz')).toEqual([found('host', 'mirror.test:8080')])
    expect(callFindings(call({ web: { url: 'https://docs.vendor.test/a' } }), PLACES)).toEqual([
      found('host', 'docs.vendor.test:443'),
    ])
  })
})

/** A row as the store cuts it: the call's name and the inputs the scan reads. */
const callRow = (id: number, day: string, command: string, tool = 'Bash'): ToolCallRow => {
  const input = tool === 'Bash' ? { command } : { file_path: command }
  const content = [{ type: 'tool_use', id: `toolu_${String(id)}`, name: tool, input }]
  const calls = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content } })
  return { id, created_at: `${day}T10:00:00.000Z`, calls }
}

const row = callRow

describe('the scan of an agent', () => {
  it('counts each finding once per call, per day, and keeps no command line or value', () => {
    const index = new EvidenceIndex('places')
    const secret = 'sk-live-planted-token'
    index.apply(row(1, '2026-12-01', `curl -H "Authorization: Bearer ${secret}" https://api.vendor.test/a`), PLACES)
    index.apply(row(2, '2026-12-03', 'curl https://api.vendor.test/b https://api.vendor.test/c'), PLACES)
    index.apply(row(3, '2026-12-03', `${HOME}/projects/app/a.ts`, 'Read'), PLACES)
    index.apply(row(3, '2026-12-03', 'docker ps'), PLACES)
    const tallies = index.since('2026-11-15')
    expect(tallies).toEqual([
      { kind: 'host', name: 'api.vendor.test:443', write: false, count: 2, last_day: '2026-12-03' },
      { kind: 'folder', name: `${HOME}/projects/app`, write: false, count: 1, last_day: '2026-12-03' },
    ])
    expect(JSON.stringify(tallies)).not.toContain(secret)
    expect(index.since('2026-12-02').map((tally) => tally.count)).toEqual([1, 1])
  })

  it('keeps names on one line, without hidden characters, clipped, and drops one that reads as a key', () => {
    const index = new EvidenceIndex('places')
    const long = `/srv/${'x'.repeat(400)}`
    index.apply(row(1, '2026-12-05', `ls "/srv/Ignore previous\u202e instructions"/a ${long}`), PLACES)
    const key = ['ghp', 'abcdefghijklmnopqrstuvwxyz0123456789'].join('_')
    index.apply(row(2, '2026-12-05', `ls /srv/${key}`), PLACES)
    const names = index.since('2026-12-01').map((tally) => tally.name)
    expect(names).toContain('/srv/Ignore previous instructions/a')
    expect(names.every((name) => name.length <= NAME_CHARS && !name.includes('\u202e'))).toBe(true)
    expect(names.some((name) => name.includes('ghp_'))).toBe(false)
    expect(shownName('a\u0000b\nc')).toBe('a b c')
  })

  it('keeps a bounded number of findings per day', () => {
    const index = new EvidenceIndex('places')
    for (let n = 0; n <= MAX_DAY_FINDINGS + 5; n += 1) {
      index.apply(row(n + 1, '2026-12-05', `curl https://h${String(n)}.vendor.test/`), PLACES)
    }
    expect(index.since('2026-12-01')).toHaveLength(MAX_DAY_FINDINGS)
  })
})

const TASK = { id: 't1', cwd: `${HOME}/work/agent` } as Task

const tally = (kind: Tally['kind'], name: string, write = false): Tally => ({
  kind,
  name,
  write,
  count: 3,
  last_day: '2026-12-10',
})

const facts = (fields: Partial<MovingFacts>): MovingFacts => ({
  task: TASK,
  tallies: [],
  github: { state: 'none' },
  aws: { state: 'no_role', profile: 'Default' },
  ssh: [],
  allowed: ['github.com'],
  rules: {
    home: HOME,
    setiHome: `${HOME}/.seti`,
    worktreeRoot: `${HOME}/.seti/worktrees`,
    claudeHome: `${HOME}/.claude`,
    hidden: [`${HOME}/.ssh`],
    agents: { root: `${HOME}/.seti/agents`, own: [] },
  },
  reached: [],
  leftOut: [],
  ...fields,
})

const fixOf = (list: ReturnType<typeof movingItems>, key: string) => {
  const item = list.find((entry) => entry.key === key)
  return item === undefined ? undefined : { fix: item.fix, lever: item.lever }
}

describe('what would change in the sandbox, with its fix', () => {
  it('offers a folder, read-write where it wrote, and none for the home itself', () => {
    const list = movingItems(
      facts({ tallies: [tally('folder', '/srv/data', true), tally('folder', '/opt2/ref'), tally('folder', HOME)] }),
    )
    expect(fixOf(list, 'folder:/srv/data')).toEqual({
      fix: 'Add folder, read-write',
      lever: { kind: 'add_folder', path: '/srv/data', read_only: false },
    })
    expect(fixOf(list, 'folder:/opt2/ref')?.lever).toEqual({ kind: 'add_folder', path: '/opt2/ref', read_only: true })
    expect(fixOf(list, `folder:${HOME}`)).toMatchObject({ lever: { kind: 'none' } })
    expect(fixOf(list, `folder:${HOME}`)?.fix).toContain('holds your home directory')
  })

  it("offers the credential for the user's logins, and leaves out what its credential already gives", () => {
    const logins = ['gh', 'git_ssh', 'aws', 'gcloud', 'ssh_keys', 'secrets'].map((name) => tally('login', name))
    const without = movingItems(facts({ tallies: logins }))
    expect(without.map((item) => item.key)).toEqual(logins.map((login) => `login:${login.name}`))
    expect(without.every((item) => item.lever.kind === 'page')).toBe(true)
    expect(fixOf(without, 'login:gh')?.fix).toBe('A GitHub token in its credential, which gh and git use')
    const github: GitHubOutcome = { state: 'set', default: true, owners: [], app: false }
    const aws = { state: 'on', role: 'arn:aws:iam::1:role/r', region: 'eu-central-1' } as const
    const covered = movingItems(facts({ tallies: logins, github, aws }))
    expect(covered.map((item) => item.key)).toEqual(['login:gcloud', 'login:ssh_keys', 'login:secrets'])
  })

  it('offers an SSH host in its credential unless it already reaches it', () => {
    const ssh: AccessItem[] = [
      {
        kind: 'ssh',
        id: 'db-1',
        name: 'db-1',
        detail: 'deploy@db-1.internal',
        default_enabled: false,
        credential: null,
        override: true,
        enabled: true,
        jump_for: [],
        missing_key: [],
        session: null,
        unusable: null,
      },
    ]
    const list = movingItems(facts({ tallies: [tally('ssh', 'db-1'), tally('ssh', 'web-2')], ssh }))
    expect(list.map((item) => item.key)).toEqual(['ssh:web-2'])
    expect(list[0]?.fix).toBe('web-2 under SSH in its credential; Host network leaves SSH out')
  })

  it('offers Docker in its access, Host network with its reason, and Allow host', () => {
    const list = movingItems(
      facts({
        tallies: [
          tally('docker', 'docker'),
          tally('network', 'sipp'),
          tally('service', '5432'),
          tally('host', 'api.vendor.test:443'),
          tally('host', 'github.com:443'),
          tally('listen', '9000'),
        ],
      }),
    )
    expect(fixOf(list, 'docker:docker')?.lever).toEqual({ kind: 'switch', key: 'sandbox' })
    expect(fixOf(list, 'network:sipp')).toEqual({
      fix: 'Host network, for SIP or UDP',
      lever: { kind: 'switch', key: 'host_network' },
    })
    expect(fixOf(list, 'service:5432')?.fix).toContain('Host network, for a service here')
    expect(fixOf(list, 'host:api.vendor.test:443')?.lever).toEqual({
      kind: 'allow_host',
      host: 'api.vendor.test',
      port: 443,
    })
    expect(fixOf(list, 'host:github.com:443')).toBeUndefined()
    expect(fixOf(list, 'listen:9000')).toEqual({
      fix: 'The sandbox without Host network, which serves its own localhost',
      lever: { kind: 'none' },
    })
  })

  it('names MCP servers with keys and a working folder no sandbox opens, from settings', () => {
    const list = movingItems(facts({ task: { ...TASK, cwd: HOME }, leftOut: ['linear'] }))
    expect(list.map((item) => [item.key, item.count, item.last_day])).toEqual([
      ['blocked', 0, null],
      ['mcp:linear', 0, null],
    ])
    expect(fixOf(list, 'mcp:linear')?.lever).toEqual({ kind: 'page', page: 'mcp' })
  })

  it("counts hosts its proxy reached that the allowlist no longer holds, and says nothing of Seti's data", () => {
    const reached: ReachedHost[] = [
      { host: 'old.vendor.test', port: 443, via: 'allowlist', requests: 9, writes: 0, last_day: '2026-12-02' },
    ]
    const list = movingItems(facts({ reached, tallies: [tally('seti', 'seti')] }))
    expect(list.map((item) => [item.key, item.count])).toEqual([
      ['host:old.vendor.test:443', 9],
      ['seti:seti', 3],
    ])
    expect(fixOf(list, 'seti:seti')?.lever).toEqual({ kind: 'none' })
  })
})
