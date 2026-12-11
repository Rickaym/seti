import { EXAMPLE_ROLES, type ContextPack, type ExampleRoleOffer } from '@seti/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from './app.js'
import { contextPacks } from './store/context.js'
import { MIGRATIONS } from './store/schema.js'
import { userApi } from './test-api.js'
import { EA_AUTH } from './test-auth.js'

describe('example roles', () => {
  const app = createApp()
  const { send } = userApi(app)

  const offers = async () => (await send<ExampleRoleOffer[]>('GET', '/context/examples')).data

  const userPacks = async () => (await contextPacks.list()).filter((pack) => !pack.builtin)

  afterEach(async () => {
    for (const pack of await userPacks()) {
      await contextPacks.remove(pack.id)
    }
  })

  it('are never seeded: a fresh install has no role until the user adds one', async () => {
    expect((await contextPacks.list()).filter((pack) => pack.kind === 'role')).toEqual([])
    expect((await offers()).map((offer) => [offer.id, offer.added])).toEqual([
      ['reviewer', false],
      ['researcher', false],
    ])
    const seeding = MIGRATIONS.filter((migration) => EXAMPLE_ROLES.some((role) => migration.sql.includes(role.name)))
    expect(seeding).toEqual([])
  })

  it("adds an example as a role pack of the user's, which deletes like any other", async () => {
    const added = await send<ContextPack>('POST', '/context/examples/reviewer')
    expect(added.status).toBe(200)
    expect(added.data).toMatchObject({ name: 'PR reviewer', kind: 'role', builtin: false })
    expect(added.data.body).toBe(EXAMPLE_ROLES[0]?.body)
    expect((await offers()).find((offer) => offer.id === 'reviewer')?.added).toBe(true)
    expect((await send('POST', '/context/examples/reviewer')).status).toBe(409)
    expect((await send('DELETE', `/context/packs/${added.data.id}`)).status).toBe(204)
    expect((await offers()).find((offer) => offer.id === 'reviewer')?.added).toBe(false)
  })

  it("never writes over the user's own pack of the same name", async () => {
    const own = await contextPacks.create({ name: 'Researcher', description: 'Mine', body: 'My own words' }, 'role')
    const res = await send('POST', '/context/examples/researcher')
    expect(res.status).toBe(409)
    expect(res.error).toMatch(/leaves it as it is/)
    expect(await contextPacks.get(own.id)).toMatchObject({ description: 'Mine', body: 'My own words' })
    expect((await userPacks()).filter((pack) => pack.name === 'Researcher')).toHaveLength(1)
  })

  it('refuses an example Seti does not ship, and lets the EA add one', async () => {
    expect((await send('POST', '/context/examples/lead')).status).toBe(400)
    const res = await send<ContextPack>('POST', '/context/examples/researcher', undefined, EA_AUTH)
    expect(res.status).toBe(200)
    expect(res.data.kind).toBe('role')
  })
})
