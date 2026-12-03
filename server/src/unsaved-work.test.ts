import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { folderUnsavedWork, unsavedWork } from './git-state.js'
import { githubSlug, type MergedPrCheck } from './merged-prs.js'

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaved-work-'))

afterAll(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function git(cwd: string, ...args: string[]): string {
  // eslint-disable-next-line sonarjs/no-os-command-from-path -- tests use the git on PATH like the server
  return execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@t.invalid', ...args], {
    cwd,
    env: GIT_ENV,
    stdio: 'pipe',
  })
    .toString()
    .trim()
}

function commit(dir: string, file: string, text: string): string {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  fs.writeFileSync(path.join(dir, file), text)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', `add ${file}`)
  return git(dir, 'rev-parse', 'HEAD')
}

let count = 0

/** A bare origin with one commit on main, a second clone that plays GitHub's merges, and a clone. */
function project(): { origin: string; github: string; clone: string } {
  count += 1
  const base = path.join(ROOT, `p${String(count)}`)
  const origin = path.join(base, 'origin.git')
  git(ROOT, 'init', '-q', '--bare', '--initial-branch=main', origin)
  const github = path.join(base, 'github')
  git(ROOT, 'clone', '-q', origin, github)
  commit(github, 'a.txt', 'a')
  git(github, 'push', '-q', 'origin', 'main')
  const clone = path.join(base, 'clone')
  git(ROOT, 'clone', '-q', origin, clone)
  return { origin, github, clone }
}

/** Pushes a branch of two commits from the clone; returns its tip. */
function pushBranch(clone: string, branch: string): string {
  git(clone, 'switch', '-q', '-c', branch)
  commit(clone, 'b.txt', 'b')
  const tip = commit(clone, 'c.txt', 'c')
  git(clone, 'push', '-q', 'origin', branch)
  return tip
}

/** Deletes the branch on the remote, as GitHub does after a merge, and prunes it in the clone. */
function deleteRemoteBranch(github: string, clone: string, branch: string): void {
  git(github, 'push', '-q', 'origin', '--delete', branch)
  git(clone, 'fetch', '-q', '--prune', 'origin')
}

function onGithub(clone: string): void {
  git(clone, 'remote', 'set-url', 'origin', 'https://github.com/acme/widget.git')
}

const asked: { slugs: readonly string[]; sha: string }[] = []

const mergedFor =
  (...merged: string[]): MergedPrCheck =>
  async (slugs, sha) => {
    asked.push({ slugs, sha })
    return Promise.resolve(merged.includes(sha))
  }

const neverAsked: MergedPrCheck = async () => Promise.reject(new Error('GitHub must not be asked'))

describe('unsaved work, judged from the remote', () => {
  it('counts a squash-merged branch as pushed by its merged pull request', async () => {
    const { github, clone } = project()
    const tip = pushBranch(clone, 'feat')
    git(github, 'fetch', '-q', 'origin', 'feat')
    commit(github, 'other.txt', 'someone else merged first')
    git(github, 'merge', '-q', '--squash', 'origin/feat')
    git(github, 'commit', '-q', '-m', 'feat (#1)')
    git(github, 'push', '-q', 'origin', 'main')
    deleteRemoteBranch(github, clone, 'feat')
    onGithub(clone)

    expect(await unsavedWork(clone, mergedFor())).toBe(`${clone} has 2 commit(s) that are not pushed`)
    asked.length = 0
    expect(await unsavedWork(clone, mergedFor(tip))).toBeNull()
    expect(asked).toEqual([{ slugs: ['acme/widget'], sha: tip }])
  })

  it('counts a rebase-merged branch as pushed by the same tree on the remote', async () => {
    const { github, clone } = project()
    pushBranch(clone, 'feat')
    git(github, 'fetch', '-q', 'origin', 'feat')
    git(github, 'cherry-pick', 'origin/main..origin/feat')
    git(github, 'push', '-q', 'origin', 'main')
    deleteRemoteBranch(github, clone, 'feat')
    onGithub(clone)

    expect(await unsavedWork(clone, mergedFor())).toBeNull()
  })

  it('keeps a branch whose pull request was closed without a merge', async () => {
    const { github, clone } = project()
    pushBranch(clone, 'feat')
    deleteRemoteBranch(github, clone, 'feat')
    onGithub(clone)

    expect(await unsavedWork(clone, mergedFor())).toBe(`${clone} has 2 commit(s) that are not pushed`)
  })

  it('keeps uncommitted and untracked files and stashes even when the work is merged', async () => {
    const { clone } = project()
    const tip = git(clone, 'rev-parse', 'HEAD')
    fs.writeFileSync(path.join(clone, '.gitignore'), 'out/\n')
    git(clone, 'add', '.gitignore')
    git(clone, 'commit', '-q', '-m', 'ignore out')
    fs.mkdirSync(path.join(clone, 'out'))
    fs.writeFileSync(path.join(clone, 'out', 'built.js'), 'ignored')
    onGithub(clone)
    const merged = mergedFor(git(clone, 'rev-parse', 'HEAD'), tip)
    expect(await unsavedWork(clone, merged)).toBeNull()

    fs.writeFileSync(path.join(clone, 'notes.md'), 'untracked')
    expect(await unsavedWork(clone, merged)).toBe(`${clone} has uncommitted changes`)
    git(clone, 'stash', 'push', '-q', '--include-untracked')
    expect(await unsavedWork(clone, merged)).toBe(`${clone} has stashed changes`)
  })

  it('judges a detached HEAD by its own commit', async () => {
    const { clone } = project()
    git(clone, 'switch', '-q', '--detach')
    const tip = commit(clone, 'd.txt', 'd')
    onGithub(clone)

    expect(await unsavedWork(clone, mergedFor())).toBe(`${clone} has 1 commit(s) that are not pushed`)
    expect(await unsavedWork(clone, mergedFor(tip))).toBeNull()
  })

  it('keeps commits in a repository with no remote without asking GitHub', async () => {
    const local = path.join(ROOT, 'local')
    fs.mkdirSync(local)
    git(local, 'init', '-q', '--initial-branch=main')
    commit(local, 'a.txt', 'a')

    expect(await unsavedWork(local, neverAsked)).toBe(`${local} has 1 commit(s) that are not pushed`)
  })

  it('keeps a folder whose repository has a worktree outside it', async () => {
    const { clone } = project()
    const outside = path.join(path.dirname(clone), 'outside-wt')
    git(clone, 'worktree', 'add', '-q', outside)

    expect(await folderUnsavedWork(clone, neverAsked)).toBe(`${clone} has a worktree outside it at ${outside}`)
    expect(await folderUnsavedWork(path.dirname(clone), neverAsked)).toBeNull()
  })
})

describe('GitHub remotes', () => {
  it('reads owner and repository from https and ssh URLs and nothing else', () => {
    expect(githubSlug('https://github.com/acme/widget.git')).toBe('acme/widget')
    expect(githubSlug('https://x-access-token:t@github.com/acme/widget')).toBe('acme/widget')
    expect(githubSlug('git@github.com:acme/widget.git')).toBe('acme/widget')
    expect(githubSlug('https://gitlab.com/acme/widget.git')).toBeNull()
    expect(githubSlug('https://github.com/acme/widget/../../other')).toBeNull()
    expect(githubSlug('/srv/git/widget.git')).toBeNull()
  })
})
