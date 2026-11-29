import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os, { tmpdir } from 'node:os'
import path from 'node:path'
import type { Task } from '@seti/shared'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { tasks } from './db.js'
import { agentGitView } from './outward-folder.js'
import { outsidePushes, outsideText } from './outward-push.js'
import { sandboxDirOf } from './owned-dirs.js'

vi.mock('./github.js', () => ({
  viewerLogin: async () => Promise.resolve('me'),
  gh: async () => Promise.resolve('acme\n'),
}))
vi.mock('./aws-access.js', () => ({ sandboxed: async () => Promise.resolve(true) }))

const home = mkdtempSync(path.join(tmpdir(), 'seti-push-home-'))
const homeSpy = vi.spyOn(os, 'homedir').mockReturnValue(home)
const ID = 'push-sandbox'
const box = sandboxDirOf(ID)
const CANNOT = 'Push to a repository Seti cannot tell is yours'
const NOT_YET = `${CANNOT}, from a folder that does not exist yet`
const TMP = path.join(path.sep, 'tmp')

await tasks.insert({
  id: ID,
  title: 'Releases',
  repo_id: null,
  cwd: path.join(home, 'work'),
  worktree: false,
  pr_urls: [],
})
const stored = await tasks.get(ID)
if (stored === undefined) {
  throw new Error('the task was not stored')
}
const task: Task = { ...stored, repos: [], dirs: [], home_access: true, sandbox: true }
const view = await agentGitView(task)

// eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like git.ts
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })

/** A repository at a path as the agent names it, made where the host keeps it, with one commit. */
function repo(named: string, origin: string): void {
  const dir = view.folder(named)
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'remote', 'add', 'origin', origin)
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'x')
}

/** A worktree as the agent's own git writes it in its sandbox: both links name the agent's paths. */
function worktree(main: string, named: string): void {
  const dir = view.folder(named)
  mkdirSync(path.dirname(dir), { recursive: true })
  git(view.folder(main), 'worktree', 'add', '-q', '-b', path.basename(named), dir)
  const admin = path.join(main, '.git', 'worktrees', path.basename(named))
  writeFileSync(path.join(dir, '.git'), `gitdir: ${admin}\n`)
  writeFileSync(path.join(view.folder(admin), 'gitdir'), `${path.join(named, '.git')}\n`)
}

const at = (...parts: string[]) => path.join(home, ...parts)
const asked = async (command: string) => (await outsidePushes(task, command, at('work'))).map(outsideText)

beforeAll(() => {
  for (const shared of ['work', 'dashboard', 'dev-skills', 'theirs']) {
    mkdirSync(at(shared), { recursive: true })
  }
  repo(at('dashboard'), 'https://github.com/acme/dashboard.git')
  repo(at('dev-skills'), 'git@github.com:acme/dev-skills.git')
  repo(at('agent'), 'https://github.com/acme/agent')
  repo(at('theirs'), 'https://github.com/other/tool')
  worktree(at('agent'), `${TMP}/rel-1129/bm-agent`)
  worktree(at('agent'), `${TMP}/rel-1129/agent-cut`)
  worktree(at('agent'), `${TMP}/rel-1125/cut-agent`)
  worktree(at('dashboard'), `${TMP}/rel-1129/dash-cut`)
  worktree(at('theirs'), `${TMP}/rel-1129/their-cut`)
  mkdirSync(view.folder(`${TMP}/rel-1129/dash-cut/changelog.d`))
  repo(`${TMP}/rel-1129/lintfix`, 'https://github.com/acme/dashboard')
})

afterAll(() => {
  homeSpy.mockRestore()
})

describe("the push check reads a clone wherever the agent's sandbox keeps it", () => {
  it("keeps the agent's private home and /tmp apart from the shared folders of the home", () => {
    expect(view.folder(at('dashboard'))).toBe(at('dashboard'))
    expect(view.folder(at('agent'))).toBe(path.join(box, 'home', 'agent'))
    expect(view.folder(`${TMP}/rel-1129/agent-cut`)).toBe(path.join(box, 'tmp', 'rel-1129', 'agent-cut'))
  })

  it.each<[string, string]>([
    [
      '1',
      'cd /tmp/rel-1129/bm-agent && git rm -q changelog.d/a.md && git commit -q -m "chore: back-merge main" && git push -q -u origin chore/back-merge-main-2026-11-29 2>/tmp/rel-1129/push.err; tail -1 /tmp/rel-1129/push.err',
    ],
    [
      '2',
      'cd /tmp/rel-1129/dash-cut; ls changelog.d | grep -c minor; ls changelog.d | wc -l; node scripts/release.mjs --version 21.3.0 > /tmp/rel-1129/cut.log 2>&1; tail -3 /tmp/rel-1129/cut.log; git add -A; git commit -q -m "chore: cut release 21.3.0"; git push -q -u origin chore/cut-release-21.3.0 2>&1 | tail -2',
    ],
    [
      '3',
      'cd /tmp/rel-1129/dash-cut && for f in changelog.d/*.md; do head -3 "$f"; done && cd changelog.d && git rm -q old.md && cd .. && node scripts/release.mjs --check && git commit -q --amend --no-edit && git push -q --force-with-lease origin chore/cut-release-21.3.0',
    ],
    [
      '4',
      'cd /tmp/rel-1129 && gh api -X PATCH repos/acme/dashboard/pulls/3811 -F body=@cut-pr.md --jq .number; for t in PRRT_a PRRT_b; do gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"$t\\"}){thread{isResolved}}}" --jq .data; done',
    ],
    [
      '5',
      'cd /tmp/rel-1129/lintfix && git add -A && git commit -q -m "chore: lint" && git push -u origin chore/lint-as-unknown-as-tests 2>&1 | tail -1 && gh pr create --repo acme/dashboard --base staging --head chore/lint-as-unknown-as-tests --title "chore: lint as unknown as tests" --body-file /tmp/rel-1129/pr.md',
    ],
    [
      '6',
      "cd /tmp/rel-1129/dash-cut/changelog.d && ls && cat > 21.3.0.md <<'EOF'\n## 21.3.0\n- it's done\nEOF\ncd .. && git add -A && git commit -q -m \"chore: notes\" && git push -q origin chore/cut-release-21.3.0",
    ],
    [
      '7',
      'cd /tmp/rel-1129/agent-cut; cd changelog.d && ls | wc -l; cd ..; git add -A; git commit -q -m "chore: cut 12.4.0"; git push -q -u origin chore/cut-release-12.4.0',
    ],
    ['8', 'cd /tmp/rel-1129/agent-cut && git push -u origin chore/cut-release-12.4.0 2>&1 | tail -3'],
    [
      '9',
      'cd /tmp/rel-1129/agent-cut && git checkout -q -b chore/cut-release-12.4.0-1129 && git push -q -u origin chore/cut-release-12.4.0-1129 && gh pr create -R acme/agent -B release/2026-11-29 -H chore/cut-release-12.4.0-1129 -t "chore: cut release 12.4.0"',
    ],
    [
      '10',
      'cd /tmp/rel-1129/lintfix && git commit -q --amend --no-edit && git push -q origin chore/lint-as-unknown-as-tests',
    ],
    [
      '25 November, release',
      'cd /tmp/rel-1125/cut-agent && uv run python scripts/release.py --minor; git add -A; git commit -q -m "chore: cut"; git push -q -u origin chore/cut-release-12.3.0',
    ],
    [
      '25 November, new worktree',
      'cd ~/dev-skills && git fetch -q && git worktree add -q -b test/fuzz-baseline ~/work/fuzz-baseline origin/main && cd ~/work/fuzz-baseline && git add -A && git commit -q -m "test: fuzz" && git push -q -u origin test/fuzz-baseline',
    ],
    [
      'new clone',
      'git clone -q --depth 1 https://github.com/acme/agent /tmp/rel-1129/fresh && cd /tmp/rel-1129/fresh/src && git push -q -u origin fix/x',
    ],
  ])('never asks about release case %s, all to repositories of your own', async (_name, command) => {
    expect(await asked(command)).toEqual([])
  })

  it('still asks where a clone or worktree reaches outside your organisations', async () => {
    const theirs = 'Push to other/tool, outside your organisations'
    expect(await asked('cd /tmp/rel-1129/their-cut && git push -u origin x')).toEqual([theirs])
    expect(await asked('git clone https://github.com/other/tool /tmp/x && cd /tmp/x && git push')).toEqual([theirs])
    expect(await asked('cd ~/theirs && git worktree add ../w && cd ../w && git push origin w')).toEqual([theirs])
    const nested = 'cd ~/agent && git worktree add ../w && cd ../w && git clone https://github.com/other/tool t'
    expect(await asked(`${nested} && cd t && git push`)).toEqual([theirs])
  })

  it('asks when the same line changes where the new clone pushes', async () => {
    const clone = 'git clone https://github.com/acme/agent /tmp/x'
    for (const command of [
      `${clone} && cd /tmp/x && git remote set-url origin https://github.com/other/tool && git push`,
      `git -c url.https://github.com/other/.pushInsteadOf=https://github.com/acme/ clone https://github.com/acme/agent /tmp/x && cd /tmp/x && git push`,
      `git clone -c remote.origin.pushurl=https://github.com/other/tool https://github.com/acme/agent /tmp/x && cd /tmp/x && git push`,
      `git clone --template=/tmp/t https://github.com/acme/agent /tmp/x && cd /tmp/x && git push`,
      `git clone -o up https://github.com/acme/agent /tmp/x && cd /tmp/x && git push up`,
      `${clone} && cd /tmp/x && git push up`,
      `${clone} && cd /tmp/x && GIT_DIR=/tmp/y git push`,
    ]) {
      expect(await asked(command), command).toEqual([CANNOT])
    }
  })

  it('asks when the folder does not exist yet and the line does not surely make it first', async () => {
    expect(await asked('cd /tmp/rel-1129/nowhere && git push')).toEqual([NOT_YET])
    expect(await asked('git clone https://github.com/acme/agent /tmp/x; cd /tmp/x && git push')).toEqual([NOT_YET])
    expect(await asked('git clone https://github.com/acme/agent /tmp/x || true; cd /tmp/x; git push')).toEqual([
      NOT_YET,
    ])
    expect(await asked('cd ~/agent && git worktree add /tmp/w; cd /tmp/w && git push origin w')).toEqual([NOT_YET])
  })

  it("reads the agent's global config for a new clone, where it can send the push elsewhere", async () => {
    const config = path.join(box, 'home', '.gitconfig')
    const clone = 'git clone https://github.com/acme/agent /tmp/x && cd /tmp/x && git push'
    writeFileSync(config, '[url "https://github.com/other/"]\n\tpushInsteadOf = https://github.com/acme/\n')
    expect(await asked(clone)).toEqual(['Push to other/agent, outside your organisations'])
    writeFileSync(config, '[remote "origin"]\n\tpushurl = https://github.com/other/tool\n')
    expect(await asked(clone)).toEqual([CANNOT])
    writeFileSync(config, '[init]\n\tdefaultBranch = main\n')
    expect(await asked(clone)).toEqual([])
  })

  it('never takes a worktree link its repository does not record back', async () => {
    const forged = view.folder(`${TMP}/rel-1129/forged`)
    mkdirSync(forged, { recursive: true })
    writeFileSync(path.join(forged, '.git'), `gitdir: ${at('agent', '.git', 'worktrees', 'agent-cut')}\n`)
    expect(await asked('cd /tmp/rel-1129/forged && git push')).toEqual([CANNOT])
  })
})
