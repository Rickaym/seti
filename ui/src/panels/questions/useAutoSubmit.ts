import { useEffect, useRef, useState } from 'react'
import type { Answers } from '@/panels/questions/useAnswers'

/** How long every answer stands, untouched, before Submit runs by itself. */
export const AUTO_SUBMIT_SECONDS = 5

/** Whether the user is writing in a text field, where a pause is not an answer. */
const writing = (): boolean =>
  document.activeElement?.matches('textarea, input:not([type=radio], [type=checkbox])') ?? false

/**
 * Counts down once every open question has its answer, then submits. A change to any answer
 * starts the count again, writing in a field waits for the field to be left, and Hold stops it
 * until the next change. A secret is never sent this way. Null while nothing counts.
 */
export function useAutoSubmit(answers: Answers, enabled: boolean): { left: number; hold: () => void } | null {
  const stamp = JSON.stringify([answers.drafts, Object.keys(answers.secrets), answers.total])
  const [state, setState] = useState({ stamp, left: AUTO_SUBMIT_SECONDS, held: false, typing: writing() })
  const live = state.stamp === stamp ? state : { stamp, left: AUTO_SUBMIT_SECONDS, held: false, typing: state.typing }
  const secret = Object.values(answers.secrets).some((value) => value !== '')
  const complete = enabled && !secret && answers.total > 0 && answers.ready === answers.total && !answers.sending
  const counting = complete && !live.held && !live.typing
  const submit = useRef(answers.submit)
  useEffect(() => {
    submit.current = answers.submit
  })
  const { left } = live

  useEffect(() => {
    const focus = () => {
      setState((prev) => ({ ...prev, left: AUTO_SUBMIT_SECONDS, typing: writing() }))
    }
    document.addEventListener('focusin', focus)
    document.addEventListener('focusout', focus)
    return () => {
      document.removeEventListener('focusin', focus)
      document.removeEventListener('focusout', focus)
    }
  }, [])

  useEffect(() => {
    if (!counting) {
      return undefined
    }
    const timer = window.setTimeout(() => {
      if (left <= 1) {
        submit.current()
      } else {
        setState((prev) => ({ ...prev, stamp, left: left - 1, held: false }))
      }
    }, 1000)
    return () => {
      window.clearTimeout(timer)
    }
  }, [counting, left, stamp])

  if (!counting) {
    return null
  }
  return {
    left: live.left,
    hold: () => {
      setState({ ...live, held: true })
    },
  }
}
