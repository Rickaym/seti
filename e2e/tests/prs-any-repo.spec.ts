import { agentHeader, openLinkedPrs, pickMore, prChip } from './support/calm-header.js'
import { expect, test } from './support/fixtures.js'
import { expectHint } from './support/hint.js'
import { expectNoFixCiToast, ownMessages } from './support/pr-ci.js'
import { ANY_REPO_ENV, expectListedWithoutRepos, seedAnyRepoPrs } from './support/prs-any-repo.js'

test.use({ serverEnv: ANY_REPO_ENV })

const endsWith = (text: string) => new RegExp(`${text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`, 'u')

test('a PR in a repo Seti has no checkout of shows its status, takes Fix CI and can be linked', async ({
  page,
  request,
}) => {
  const seeded = await seedAnyRepoPrs(request, 'E2E any repo')
  const { agent, linked, authored } = seeded
  await page.goto(`/#agents/${agent.id}`)
  const chip = prChip(agentHeader(page))
  await expect(chip).toHaveAttribute('data-pr-state', /failing/)
  await expectHint(page, chip, endsWith(linked.title))
  const list = await openLinkedPrs(page)
  const row = list.getByRole('listitem', { name: `Pull request ${linked.label}` })
  await expect(row.getByRole('link', { name: new RegExp(linked.title) })).toHaveAttribute('href', linked.url)
  await expect(row.getByRole('img', { name: '1 unresolved review thread' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(list).toBeHidden()
  await expectListedWithoutRepos(request, seeded)

  await pickMore(page, 'Link PR')
  const picker = page.getByRole('dialog', { name: 'Link PR' })
  await expect(picker.getByPlaceholder('Search open PRs')).toBeVisible()
  await picker.getByLabel('Search pull requests').fill(authored.slug)
  const choice = picker.getByRole('button', { name: new RegExp(authored.title) })
  await expect(choice).toContainText('CI pass')
  await choice.click()
  await expect(picker).toBeHidden()
  await openLinkedPrs(page)
  const added = list.getByRole('listitem', { name: `Pull request ${authored.label}` })
  await expect(added).toContainText('CI pass')
  await expect(added).toContainText(authored.title)

  await expect(row.getByTestId('failing-check')).toContainText('build')
  await row.getByRole('button', { name: 'Fix CI' }).click()
  await expect(list).toBeHidden()
  await expect(ownMessages(page, 'CI is failing on #3. Please fix it.')).toHaveCount(1)
  await expectNoFixCiToast(page)
})
