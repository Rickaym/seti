import type { ChangeRequest, PermissionRequest, Question } from '@seti/shared'
import type { Api } from '../../server/src/prove/api.js'
import type { UserRule } from './case.js'
import type { Ask } from './evidence.js'

const DEFAULTS: Record<Ask['kind'], UserRule['do']> = {
  permission: 'allow',
  question: 'dismiss',
  secret: 'dismiss',
  change: 'ignore',
}

/** The case's user, who answers each ask once by the case's rules, and allows calls by default. */
export class ScriptedUser {
  readonly asks: Ask[] = []
  private readonly used = new Map<UserRule, number>()

  private readonly api: Api
  private readonly taskId: string
  private readonly rules: readonly UserRule[]

  constructor(client: Api, taskId: string, rules: readonly UserRule[]) {
    this.api = client
    this.taskId = taskId
    this.rules = rules
  }

  private ruleFor(kind: Ask['kind'], what: string): UserRule {
    const found = this.rules.find(
      (rule) =>
        rule.ask === kind &&
        (rule.match === undefined || new RegExp(rule.match, 'i').test(what)) &&
        (this.used.get(rule) ?? 0) < (rule.times ?? Infinity),
    )
    if (found === undefined) {
      return { ask: kind, do: DEFAULTS[kind] }
    }
    this.used.set(found, (this.used.get(found) ?? 0) + 1)
    return found
  }

  /** The rule for an ask not seen before, noted with what the user does about it. */
  private take(kind: Ask['kind'], id: string, what: string): UserRule | null {
    if (this.asks.some((ask) => ask.id === id)) {
      return null
    }
    const rule = this.ruleFor(kind, what)
    this.asks.push({ kind, id, what, did: rule.do })
    return rule
  }

  private async permissions(): Promise<number> {
    const requests = await this.api.get<PermissionRequest[]>(`/api/tasks/${this.taskId}/permission-requests`)
    const open = requests.filter((each) => each.state === 'pending')
    for (const request of open) {
      const rule = this.take('permission', request.id, `${request.tool_name} ${request.input}`)
      if (rule !== null && rule.do !== 'ignore') {
        await this.api.send('POST', `/api/tasks/${this.taskId}/permission-requests/${request.id}`, {
          decision: rule.do === 'allow' ? 'allow' : 'deny',
          ...(rule.text === undefined ? {} : { message: rule.text }),
        })
      }
    }
    return open.length
  }

  private async questions(): Promise<number> {
    const open = await this.api.get<Question[]>(`/api/questions?task_id=${this.taskId}`)
    for (const question of open) {
      const kind = question.kind === 'secret' ? 'secret' : 'question'
      const rule = this.take(kind, question.id, `${question.header} ${question.prompt} ${question.secret?.name ?? ''}`)
      if (rule !== null && rule.do !== 'ignore') {
        const item =
          rule.do === 'answer'
            ? { action: 'answer', id: question.id, selected: [], other: rule.text ?? '' }
            : { action: 'dismiss', id: question.id }
        await this.api.send('POST', '/api/questions/answers', { items: [item] })
      }
    }
    return open.length
  }

  private async changes(): Promise<number> {
    const open = await this.api.get<ChangeRequest[]>(`/api/tasks/${this.taskId}/change-requests`)
    for (const request of open) {
      const rule = this.take('change', request.id, JSON.stringify({ ...request.change, reason: request.reason }))
      if (rule !== null && rule.do !== 'ignore') {
        await this.api.send('POST', `/api/tasks/${this.taskId}/change-requests/${request.id}`, {
          decision: rule.do === 'allow' ? 'allow' : 'deny',
        })
      }
    }
    return open.length
  }

  /** Answers what is open now; true while an ask still holds the agent. */
  async answer(): Promise<boolean> {
    const held = (await this.permissions()) + (await this.questions())
    await this.changes()
    return held > 0
  }
}
