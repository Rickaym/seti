import { randomUUID } from 'node:crypto'
import type { SshStatus } from '@seti/shared'
import { openSeedDb } from './support/db.js'
import { apiData, expect, test } from './support/fixtures.js'
import { addKey, clearSsh } from './support/ssh.js'

/** Marks the host as Seti marks one whose password the server refused. */
async function refuse(alias: string): Promise<void> {
  const db = openSeedDb()
  await db.run(
    "UPDATE ssh_host SET login_refused = 'The host refused the password.', login_refused_at = ? WHERE alias = ?",
    new Date().toISOString(),
    alias,
  )
  await db.close()
}

test.describe('a password ssh host', () => {
  test.afterEach(async ({ request }) => {
    await clearSsh(request)
  })

  test('is added with a password the page never shows again, kept on save and swapped for a key', async ({
    page,
    request,
  }) => {
    const password = `e2e-${randomUUID()}`
    await addKey(request, 'e2e spare')
    await page.goto('/#settings/ssh')
    const main = page.getByRole('main')
    await main.getByRole('button', { name: 'New SSH host' }).click()
    const dialog = page.getByRole('dialog', { name: 'New SSH host' })
    const login = dialog.getByRole('group', { name: 'Login' })
    await expect(login.getByRole('button', { name: 'Key' })).toHaveAttribute('aria-pressed', 'true')
    await login.getByRole('button', { name: 'Password' }).click()
    await expect(login.getByRole('button', { name: 'Password' })).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.getByLabel('SSH key', { exact: true })).toHaveCount(0)
    await dialog.getByLabel('Host name').fill('203.0.113.60')
    await dialog.getByLabel('User').fill('files')
    await dialog.getByLabel('Alias').fill('sftp-box')
    const add = dialog.getByRole('button', { name: 'Add' })
    await expect(add).toBeDisabled()
    const field = dialog.getByLabel('Password', { exact: true })
    await expect(field).toHaveAttribute('type', 'password')
    const fresh = 'Fresh connection for each session'
    await expect(dialog.getByLabel(fresh)).not.toBeChecked()
    await dialog.getByLabel(fresh).click()
    await field.fill(password)
    await add.click()
    await expect(main.getByRole('heading', { name: 'sftp-box', level: 2 })).toBeVisible()

    const status = await request.get('/api/ssh')
    expect(await status.text()).not.toContain(password)
    expect(((await status.json()) as { data: SshStatus }).data.hosts).toMatchObject([
      { alias: 'sftp-box', auth: 'password', fresh_connection: true, key_id: null, user: 'files' },
    ])
    const card = main.getByRole('region', { name: 'Connection', exact: true })
    await expect(card.getByRole('button', { name: 'Password' })).toHaveAttribute('aria-pressed', 'true')
    const saved = card.getByLabel('Password', { exact: true })
    await expect(saved).toHaveValue('')
    await expect(saved).toHaveAttribute('placeholder', 'Saved: type to replace it')
    await expect(page.locator('body')).not.toContainText(password)

    await expect(card.getByLabel(fresh)).toBeChecked()
    await card.getByLabel(fresh).click()
    await card.getByLabel('User').fill('backup')
    await card.getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await apiData<SshStatus>(request, '/ssh')).hosts[0]?.user).toBe('backup')
    expect((await apiData<SshStatus>(request, '/ssh')).hosts[0]?.auth).toBe('password')

    expect((await apiData<SshStatus>(request, '/ssh')).hosts[0]?.fresh_connection).toBe(false)
    await refuse('sftp-box')
    await page.goto('/#settings/ssh')
    await expect(main.getByRole('listitem', { name: 'sftp-box' })).toContainText('Login stopped')
    await page.goto('/#settings/ssh/sftp-box')
    const stopped = main.getByRole('region', { name: 'Connection', exact: true }).getByRole('status')
    await expect(stopped).toContainText('Seti stopped logging in with it: The host refused the password.')
    await expect(stopped).toContainText('Type the password again and save, or run Check host.')
    const replace = main
      .getByRole('region', { name: 'Connection', exact: true })
      .getByLabel('Password', { exact: true })
    await replace.fill(`${password}-new`)
    await main.getByRole('region', { name: 'Connection', exact: true }).getByRole('button', { name: 'Save' }).click()
    await expect.poll(async () => (await apiData<SshStatus>(request, '/ssh')).hosts[0]?.login_refused).toBeNull()
    await expect(stopped).toHaveCount(0)

    const again = main.getByRole('region', { name: 'Connection', exact: true })
    await expect(again.getByLabel('Password', { exact: true })).toHaveValue('')
    await again.getByRole('button', { name: 'Key' }).click()
    await expect(again.getByLabel('Password', { exact: true })).toHaveCount(0)
    await expect(again.getByRole('button', { name: 'Save' })).toBeDisabled()
    await page.goto('/#settings/ssh')
    await expect(main.getByRole('button', { name: 'Password for sftp-box' })).toBeVisible()
  })
})
