import {
  modDevInput,
  modDevModeInput,
  modBisectAnswerInput,
  modDiffQuery,
  modUpdateQuery,
  modHashInput,
  modInstallInput,
  modParams,
  modPreviewInput,
  modUninstallInput,
  modUpdateApplyInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { ok, valid, validJson } from '../http.js'
import { listMods } from '../mods/actions.js'
import { answerBisect, endBisect, startBisect } from '../mods/bisect.js'
import { requireUserConsent } from '../mods/consent-guard.js'
import { loadDev, setDevMode, stopWatching, watchIfDev } from '../mods/dev.js'
import { installMod, previewInstall, rollbackMod, uninstallMod } from '../mods/install.js'
import { updateChangelog, updateDiff } from '../mods/update-files.js'
import { applyUpdate, checkForUpdate, skipUpdate } from '../mods/updates.js'
import { modLogs } from '../store/mod-logic.js'

const param = valid('param', modParams)

/** Install, consent, updates, rollback, uninstall, Developer mode and bisect: the user's alone. */
export const modAdminRoutes = new Hono()
  .post('/preview', validJson(modPreviewInput), async (c) => ok(c, await previewInstall(c.req.valid('json').source)))
  .post('/install', validJson(modInstallInput), async (c) => {
    const input = c.req.valid('json')
    await installMod(input)
    await watchIfDev(input.mod_id)
    return ok(c, await listMods())
  })
  .put('/dev-mode', validJson(modDevModeInput), async (c) => {
    await setDevMode(c.req.valid('json').on)
    return ok(c, await listMods())
  })
  .post('/dev', validJson(modDevInput), async (c) => ok(c, await loadDev(c.req.valid('json').path)))
  .post('/bisect', async (c) => ok(c, await startBisect()))
  .post('/bisect/answer', validJson(modBisectAnswerInput), async (c) =>
    ok(c, await answerBisect(c.req.valid('json').broken)),
  )
  .post('/bisect/keep', async (c) => {
    await endBisect(true)
    return ok(c, await listMods())
  })
  .delete('/bisect', async (c) => {
    await endBisect(false)
    return ok(c, await listMods())
  })
  .get('/mods/:id/log', param, async (c) => {
    await requireUserConsent({ stepUp: false })
    return ok(c, await modLogs.newest(c.req.valid('param').id, 200))
  })
  .get('/mods/:id/update/diff', param, valid('query', modDiffQuery), async (c) => {
    const { hash, path } = c.req.valid('query')
    return ok(c, await updateDiff(c.req.valid('param').id, hash, path))
  })
  .get('/mods/:id/update/changelog', param, valid('query', modUpdateQuery), async (c) =>
    ok(c, await updateChangelog(c.req.valid('param').id, c.req.valid('query').hash)),
  )
  .post('/mods/:id/update/check', param, async (c) => ok(c, { message: await checkForUpdate(c.req.valid('param').id) }))
  .post('/mods/:id/update/apply', param, validJson(modUpdateApplyInput), async (c) => {
    await applyUpdate(c.req.valid('param').id, c.req.valid('json'))
    return ok(c, await listMods())
  })
  .post('/mods/:id/update/skip', param, validJson(modHashInput), async (c) => {
    await skipUpdate(c.req.valid('param').id, c.req.valid('json').hash)
    return ok(c, await listMods())
  })
  .post('/mods/:id/rollback', param, validJson(modHashInput), async (c) => {
    await rollbackMod(c.req.valid('param').id, c.req.valid('json').hash)
    return ok(c, await listMods())
  })
  .post('/mods/:id/uninstall', param, validJson(modUninstallInput), async (c) => {
    const { id } = c.req.valid('param')
    await uninstallMod(id, c.req.valid('json').delete_data)
    stopWatching(id)
    return ok(c, await listMods())
  })
