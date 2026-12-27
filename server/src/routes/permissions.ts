import {
  addPermissionRuleInput,
  addPermissionRulesInput,
  answerPermissionInput,
  applyStarterRulesInput,
  auditedCallParams,
  auditedCallsQuery,
  auditedSeenInput,
  declineStarterRulesInput,
  permissionRequestParams,
  permissionRuleParams,
  permissionTimeoutInput,
  policyShadowQuery,
  reviewCoverageQuery,
  setBypassInput,
  shadowSince,
  ruleBranchesInput,
  ruleEffectsInput,
  taskPermissionRuleParams,
  undoPermissionRulesInput,
} from '@seti/shared'
import { Hono } from 'hono'
import { askNextTime, listAudited, markAuditedSeen } from '../audited-list.js'
import { setBypass } from '../bypass.js'
import { eaAnswerOnWord } from '../ea-authority.js'
import { eaReadOnly } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import {
  addPermissionRule,
  addPermissionRules,
  agentPermissions,
  answerPermission,
  pendingRequests,
  permissionPolicy,
  removePermissionRule,
  ruleCoverage,
  taskFor,
  taskRequests,
  undoPermissionRules,
} from '../permission-rules.js'
import { permissionTimeout, setPermissionTimeout } from '../permission-timeout.js'
import { forReader } from '../request-reader.js'
import { missingBranches } from '../rule-branches.js'
import { ruleEffects } from '../rule-effects.js'
import { applyStarterRules, declineStarterRules, starterRuleSets } from '../starter-rules.js'
import { policyShadow } from '../store/policy-shadow.js'

/**
 * The EA may list rules and requests, never change rules; it answers a request only on the user's
 * word (eaAnswerOnWord).
 */
const userOnly = eaReadOnly('change permission rules, the request timeout or the audited list')

const bypassUserOnly = eaReadOnly("turn an agent's Bypass on or off")

export const permissionRoutes = new Hono()
  .use('*', userOnly)
  .get('/', async (c) => ok(c, await permissionPolicy()))
  .post('/rules', validJson(addPermissionRuleInput), async (c) =>
    ok(c, await addPermissionRule(null, c.req.valid('json'))),
  )
  .post('/rules/batch', validJson(addPermissionRulesInput), async (c) =>
    ok(c, await addPermissionRules(null, c.req.valid('json'))),
  )
  .post('/rules/undo', validJson(undoPermissionRulesInput), async (c) =>
    ok(c, await undoPermissionRules(null, c.req.valid('json'))),
  )
  .post('/rules/effects', validJson(ruleEffectsInput), async (c) => ok(c, await ruleEffects(c.req.valid('json').rules)))
  .post('/rules/branches', validJson(ruleBranchesInput), async (c) =>
    ok(c, await missingBranches(c.req.valid('json').rules)),
  )
  .get('/rules/coverage', valid('query', reviewCoverageQuery), async (c) =>
    ok(c, await ruleCoverage(null, c.req.valid('query').rule)),
  )
  .delete('/rules/:rule_id', valid('param', permissionRuleParams), async (c) => {
    await removePermissionRule(null, c.req.valid('param').rule_id)
    return c.body(null, 204)
  })
  .get('/starter-rules', async (c) => ok(c, await starterRuleSets()))
  .post('/starter-rules', validJson(applyStarterRulesInput), async (c) =>
    ok(c, await applyStarterRules(c.req.valid('json'))),
  )
  .post('/starter-rules/decline', validJson(declineStarterRulesInput), async (c) => {
    await declineStarterRules(c.req.valid('json').server)
    return ok(c, await starterRuleSets())
  })
  .get('/audited', valid('query', auditedCallsQuery), async (c) => ok(c, await listAudited(c.req.valid('query'))))
  .post('/audited/seen', validJson(auditedSeenInput), async (c) => ok(c, await markAuditedSeen(c.req.valid('json'))))
  .post('/audited/:call_id/ask', valid('param', auditedCallParams), async (c) =>
    ok(c, await askNextTime(c.req.valid('param').call_id)),
  )
  .get('/requests', async (c) => ok(c, await pendingRequests()))
  .get('/timeout', async (c) => ok(c, await permissionTimeout()))
  .get('/shadow', valid('query', policyShadowQuery), async (c) =>
    ok(c, await policyShadow.summary(shadowSince(c.req.valid('query').days))),
  )
  .put('/timeout', validJson(permissionTimeoutInput), async (c) =>
    ok(c, await setPermissionTimeout(c.req.valid('json'))),
  )

export const taskPermissionRoutes = new Hono()
  .get('/:id/permissions', async (c) => ok(c, await agentPermissions(await taskFor(c.req.param('id')))))
  .post('/:id/permissions/rules', userOnly, validJson(addPermissionRuleInput), async (c) =>
    ok(c, await addPermissionRule(await taskFor(c.req.param('id')), c.req.valid('json'))),
  )
  .post('/:id/permissions/rules/batch', userOnly, validJson(addPermissionRulesInput), async (c) =>
    ok(c, await addPermissionRules(await taskFor(c.req.param('id')), c.req.valid('json'))),
  )
  .post('/:id/permissions/rules/undo', userOnly, validJson(undoPermissionRulesInput), async (c) =>
    ok(c, await undoPermissionRules(await taskFor(c.req.param('id')), c.req.valid('json'))),
  )
  .get('/:id/permissions/rules/coverage', valid('query', reviewCoverageQuery), async (c) =>
    ok(c, await ruleCoverage(await taskFor(c.req.param('id')), c.req.valid('query').rule)),
  )
  .delete('/:id/permissions/rules/:rule_id', userOnly, valid('param', taskPermissionRuleParams), async (c) => {
    const { id, rule_id } = c.req.valid('param')
    await removePermissionRule(await taskFor(id), rule_id)
    return c.body(null, 204)
  })
  .put('/:id/permissions/bypass', bypassUserOnly, validJson(setBypassInput), async (c) =>
    ok(c, await setBypass(await taskFor(c.req.param('id')), c.req.valid('json').hours)),
  )
  .get('/:id/permission-requests', async (c) => ok(c, await taskRequests((await taskFor(c.req.param('id'))).id)))
  .post(
    '/:id/permission-requests/:request_id',
    valid('param', permissionRequestParams),
    validJson(answerPermissionInput),
    async (c) => {
      const { id, request_id } = c.req.valid('param')
      const input = c.req.valid('json')
      const task = await taskFor(id)
      const onWord = await eaAnswerOnWord(c, task, request_id, input)
      return ok(c, forReader(await answerPermission(task, request_id, input, onWord)))
    },
  )
