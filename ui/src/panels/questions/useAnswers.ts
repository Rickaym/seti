import type { Question, QuestionAnswerItem } from '@seti/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from '@/lib/toast'
import { answerItem, draftOf, isAnswered, type Draft } from '@/panels/questions/drafts'
import { chosenName, nameProblem } from '@/panels/questions/secret-name'
import { useSend, type SecretEntry } from '@/panels/questions/useSend'

const without = <T>(record: Readonly<Record<string, T>>, ids: readonly string[]) =>
  Object.fromEntries(Object.entries(record).filter(([id]) => !ids.includes(id)))

/** What the user entered for secret questions: values and the names chosen for them, by id. */
interface SecretDrafts {
  values: Readonly<Record<string, string>>
  names: Readonly<Record<string, string>>
}

/** Whether a secret has a value and a name it can go under. */
function secretReady(question: Question, secrets: SecretDrafts): boolean {
  const name = chosenName(question, secrets.names)
  return (secrets.values[question.id] ?? '') !== '' && (name === undefined || nameProblem(name) === null)
}

/** Whether Submit all sends the question: a ready secret, else a picked or written answer. */
const isReady = (question: Question, drafts: Readonly<Record<string, Draft>>, secrets: SecretDrafts) =>
  question.kind === 'secret' ? secretReady(question, secrets) : isAnswered(draftOf(drafts, question))

/** What goes to a secret question's own route: its value, and its name when the user changed it. */
function secretEntry(question: Question, secrets: SecretDrafts): SecretEntry {
  const name = chosenName(question, secrets.names)
  const value = secrets.values[question.id] ?? ''
  return name === undefined ? { id: question.id, value } : { id: question.id, value, name }
}

/** A refused secret shows on its card; one whose card went away, as it closed, gets a toast. */
function useToastGone(refused: Readonly<Record<string, string>>, questions: readonly Question[]) {
  const told = useRef(new Set<string>())
  useEffect(() => {
    for (const [id, text] of Object.entries(refused)) {
      if (!told.current.has(id) && !questions.some((question) => question.id === id)) {
        told.current.add(id)
        toast.error(text)
      }
    }
  }, [refused, questions])
}

/**
 * The user's drafts for open questions and how they go out: one question or agent at a time, or
 * every answered one with Submit all.
 */
export function useAnswers(questions: readonly Question[]) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [names, setNames] = useState<Record<string, string>>({})
  const { send, sending, summary, refused, forget } = useSend((ids) => {
    setDrafts((prev) => without(prev, ids))
    setSecrets((prev) => without(prev, ids))
    setNames((prev) => without(prev, ids))
  })
  const entered = { values: secrets, names }
  useToastGone(refused, questions)
  const dispatch = (items: QuestionAnswerItem[], entries: readonly SecretEntry[] = []) => {
    void send(items, entries)
  }
  const ready = questions.filter((question) => isReady(question, drafts, entered))
  const submit = () => {
    const [secret, plain] = [ready.filter((q) => q.kind === 'secret'), ready.filter((q) => q.kind !== 'secret')]
    const entries = secret.map((question) => secretEntry(question, entered))
    dispatch(
      plain.map((question) => answerItem(question, draftOf(drafts, question))),
      entries,
    )
  }
  return {
    drafts,
    onDraft: (id: string, draft: Draft) => {
      setDrafts((prev) => ({ ...prev, [id]: draft }))
    },
    secrets,
    onSecret: (id: string, value: string) => {
      setSecrets((prev) => ({ ...prev, [id]: value }))
    },
    names,
    onName: (id: string, name: string) => {
      setNames((prev) => ({ ...prev, [id]: name }))
      forget(id)
    },
    /** Why Seti refused the last send of a secret, by question id. */
    refused,
    secretEntry: (question: Question) => secretEntry(question, entered),
    dispatch,
    submit,
    ready: ready.length,
    total: questions.length,
    /** One ask for a new value waits alone: its own Save and Deny answer it, so Submit adds nothing. */
    ownAnswer: questions.length === 1 && questions[0]?.secret?.replaces !== undefined,
    sending,
    summary,
  }
}

export type Answers = ReturnType<typeof useAnswers>
