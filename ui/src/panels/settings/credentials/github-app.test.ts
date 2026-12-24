import type { CredentialProfile, ProfileGitHubApp } from '@seti/shared'
import { describe, expect, it } from 'vitest'
import { appHint, appOwnersText, appState, appWho, removeAppMessage } from './github-app'

const APP: ProfileGitHubApp = {
  client_id: 'Iv1.0123abcd',
  name: 'Octo App',
  bot: 'octo-app[bot]',
  owners: ['octo-org', 'octocat'],
  permissions: { contents: 'write', pull_requests: 'read' },
  error: null,
  checked_at: '2026-12-24T10:00:00Z',
  updated_at: '2026-12-24T09:00:00Z',
}
const CHECKING: ProfileGitHubApp = { ...APP, name: null, bot: null, owners: [], permissions: {}, checked_at: null }

const profile = (app: ProfileGitHubApp | null, defaultToken: boolean) =>
  ({
    name: 'Work',
    github: { default: { configured: defaultToken, updated_at: null }, owners: [], app },
  }) as unknown as CredentialProfile

describe('appState', () => {
  it('is none, checking until GitHub answers, then shown', () => {
    expect(appState(null)).toBe('none')
    expect(appState(CHECKING)).toBe('checking')
    expect(appState(APP)).toBe('shown')
    expect(appState({ ...CHECKING, error: 'GitHub refused the key' })).toBe('shown')
  })
})

describe('what the row says', () => {
  it('names the bot, else the name, else the client id', () => {
    expect(appWho(APP)).toBe('octo-app[bot]')
    expect(appWho({ ...APP, bot: null })).toBe('Octo App')
    expect(appWho(CHECKING)).toBe('Iv1.0123abcd')
    expect(appWho({ ...CHECKING, client_id: null })).toBe('GitHub App')
  })

  it('lists the owners, says when there are none, and says nothing before GitHub answers', () => {
    expect(appOwnersText(APP)).toBe('On octo-org, octocat')
    expect(appOwnersText({ ...APP, owners: [] })).toBe('Not installed on any account yet')
    expect(appOwnersText(CHECKING)).toBeNull()
  })

  it('puts the client id and permissions in the hint', () => {
    expect(appHint(APP)).toBe('Client id Iv1.0123abcd. Permissions: contents write, pull requests read.')
    expect(appHint(CHECKING)).toBe('Client id Iv1.0123abcd.')
    expect(appHint({ ...CHECKING, client_id: null })).toBe('The stored App cannot be read.')
  })
})

describe('removeAppMessage', () => {
  it('says which sign-in the agents fall back to', () => {
    expect(removeAppMessage(profile(APP, true))).toBe(
      'Agents using Work stop signing in as octo-app[bot] at their next start. Owners without their own token use ' +
        'the default token instead. The key is deleted; set the App again to bring it back.',
    )
    expect(removeAppMessage(profile(APP, false))).toContain('Owners without their own token get no GitHub sign-in.')
  })
})
