import { answerQuestionsInput, questionListQuery, secretQuestionParams, supplySecretInput } from '@seti/shared'
import { Hono } from 'hono'
import { notEa } from '../ea-guard.js'
import { ok, valid, validJson } from '../http.js'
import { answerQuestions } from '../question-answers.js'
import { withUnreadAnswers } from '../question-delivery.js'
import { withReplacements } from '../secret-again.js'
import { supplySecret } from '../secret-questions.js'
import { questions } from '../store/questions.js'

/** Questions agents ask the user, under /api/questions; the user and the EA answer them. */
export const questionRoutes = new Hono()
  .get('/', valid('query', questionListQuery), async (c) => {
    const { task_id, all } = c.req.valid('query')
    const listed =
      task_id !== undefined && all === 'true' ? await questions.forTask(task_id) : await questions.openList(task_id)
    return ok(c, await withUnreadAnswers(await withReplacements(listed)))
  })
  .post('/answers', validJson(answerQuestionsInput), async (c) => ok(c, await answerQuestions(c.req.valid('json'))))
  .post(
    '/:id/secret',
    notEa('answer a secret question'),
    valid('param', secretQuestionParams),
    validJson(supplySecretInput),
    async (c) => {
      const { value, name } = c.req.valid('json')
      return ok(c, await supplySecret(c.req.valid('param').id, value, name))
    },
  )
