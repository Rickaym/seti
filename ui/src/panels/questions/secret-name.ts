import { connectionEnv, type Question } from '@seti/shared'

/** Whether the user may name the variable: a first ask, never an ask for a new value. */
export const renameable = (question: Question) =>
  question.secret !== null && question.secret.reason === undefined && question.secret.replaces === undefined

/** Why the name cannot hold the secret, in the words connections use, or null when it can. */
export function nameProblem(name: string): string | null {
  const parsed = connectionEnv.safeParse(name)
  return parsed.success ? null : (parsed.error.issues[0]?.message ?? 'Use another name')
}

/** The name the user chose when it differs from the one asked; undefined keeps the asked one. */
export function chosenName(question: Question, names: Readonly<Record<string, string>>): string | undefined {
  const name = names[question.id]
  return name === undefined || name === question.secret?.name ? undefined : name
}
