import { EXAMPLE_ROLES, type ContextPack, type ExampleRoleId, type ExampleRoleOffer } from '@seti/shared'
import { createPack } from './context-changes.js'
import { HttpError } from './http.js'
import { contextPacks } from './store/context.js'

const takenNames = async () => new Set((await contextPacks.list()).map((pack) => pack.name))

/** The example roles, each marked added once a pack has its name. */
export async function exampleRoles(): Promise<ExampleRoleOffer[]> {
  const taken = await takenNames()
  return EXAMPLE_ROLES.map(({ body: _body, ...example }) => ({ ...example, added: taken.has(example.name) }))
}

/**
 * Adds an example as a role pack of the user's, which they change or delete like any other. A
 * pack with its name already is left as it is: the example is refused, never written over it.
 */
export async function addExampleRole(id: ExampleRoleId): Promise<ContextPack> {
  const example = EXAMPLE_ROLES.find((each) => each.id === id)
  if (example === undefined) {
    throw new HttpError(404, 'No such example role')
  }
  if ((await takenNames()).has(example.name)) {
    throw new HttpError(409, `A pack named ${example.name} exists already; Seti leaves it as it is`)
  }
  const { name, description, body } = example
  return (await createPack({ name, description, body }, 'role')).value
}
