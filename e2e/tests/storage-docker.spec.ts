import { diskHealth, serveDiskHealth } from './support/disk.js'
import { DOCKER_ENV, dockerCalls } from './support/fake-docker.js'
import { expect, test } from './support/fixtures.js'
import { reachStatusItem, statusItemHint } from './support/frame.js'

test.use({ serverEnv: DOCKER_ENV })

const GB = 1024 ** 3

test("Storage shows Docker's use on its disk, and Prune unused removes only what is unused", async ({ page }) => {
  await page.goto('/#settings/storage')
  const docker = page.getByRole('main').getByRole('region', { name: 'Disks' }).getByLabel('Docker')
  await expect(docker).toContainText('Docker 128.0 GB', { timeout: 20_000 })
  await expect(docker).toContainText('108.0 GB unused')
  await expect(docker).toContainText('images 90.0 GB, build cache 30.0 GB, containers 2.0 GB, volumes 6.0 GB')
  await expect(docker).toContainText(/measured \d+s ago|measured \d+m ago/)

  await docker.getByRole('button', { name: 'Prune unused' }).click()
  const dialog = page.getByRole('dialog', { name: 'Prune Docker' })
  await expect(dialog).toContainText('Remove about 108.0 GB of unused Docker images and build cache?')
  await expect(dialog).toContainText('Only the images listed here go')
  await expect(dialog).toContainText('Images built on this machine cannot be downloaded again')
  await expect(dialog).toContainText('Images that go: shop-web:latest (60.0 GB, built here), postgres:16 (20.0 GB).')
  await dialog.getByRole('button', { name: 'Prune' }).click()

  await expect(page.getByText('Pruned Docker, freed 108.0 GB')).toBeVisible()
  const writes = dockerCalls.filter((call) => !call.startsWith('GET'))
  expect(writes).toEqual(['DELETE /images/shop-web:latest', 'DELETE /images/postgres:16', 'POST /build/prune?all=true'])
  await expect(docker).toContainText('Docker 20.0 GB', { timeout: 20_000 })
})

test('the disk warning names Docker when it holds a large share of the disk', async ({ page }) => {
  const health = diskHealth('warning')
  const [data, postgres] = health.disks
  if (data === undefined || postgres === undefined) {
    throw new Error('the disk health fixture has two disks')
  }
  await serveDiskHealth(page, { ...health, disks: [{ ...data, docker_bytes: 128 * GB }, postgres] })
  await page.goto('/#settings/storage')
  const item = await reachStatusItem(page, 'Disk filling up')
  await expect(await statusItemHint(page, item)).toContainText('Docker holds 128 GB of it.')
  await page.keyboard.press('Escape')
  const disks = page.getByRole('main').getByRole('region', { name: 'Disks' })
  await expect(disks.getByRole('listitem').filter({ hasText: "Seti's data" })).toContainText(
    'Docker holds 128 GB of it.',
  )
})
