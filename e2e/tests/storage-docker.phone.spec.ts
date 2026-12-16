import { DOCKER_ENV, dockerCalls, seedNightlyDockerPrune } from './support/fake-docker.js'
import { expect, test } from './support/fixtures.js'
import { expectFitsPhone } from './support/phone-layout.js'

test.use({ serverEnv: DOCKER_ENV })

test("a phone shows Docker's use in Storage and prunes it after the confirmation", async ({ page }) => {
  await seedNightlyDockerPrune()
  await page.goto('/#settings/storage')
  const docker = page.getByRole('main').getByRole('region', { name: 'Disks' }).getByLabel('Docker')
  await expect(docker).toContainText('Docker 128.0 GB', { timeout: 20_000 })
  await expect(docker).toContainText('nightly clean freed 25.0 GB')
  await expectFitsPhone(page, 'Storage with Docker')
  const prune = docker.getByRole('button', { name: 'Prune unused' })
  expect((await prune.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await prune.click()
  const dialog = page.getByRole('dialog', { name: 'Prune Docker' })
  await expect(dialog).toContainText('108.0 GB')
  await dialog.getByRole('button', { name: 'Prune' }).click()
  await expect(page.getByText('Pruned Docker, freed 108.0 GB')).toBeVisible()
  expect(dockerCalls.filter((call) => call.startsWith('POST'))).toHaveLength(2)
})
