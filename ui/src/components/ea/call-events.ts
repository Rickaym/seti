import {
  RTVIEvent,
  type BotOutputData,
  type LLMFunctionCallInProgressData,
  type LLMFunctionCallStoppedData,
  type Participant,
  type PipecatClient,
  type UserInputData,
} from '@pipecat-ai/client-js'
import { eaActionMessage, eaProgressMessage, eaWakeMessage } from '@seti/shared'
import type { CallAction } from './call-state'

/** Turns the bot's RTVI events into call actions: speech, captions, tools and the wake word. */
export function listen(client: PipecatClient, dispatch: (action: CallAction) => void): void {
  const caption = (event: Extract<CallAction, { type: 'caption' }>['event']) => {
    dispatch({ type: 'caption', event })
  }
  let tracks: { local: MediaStreamTrack | null; bot: MediaStreamTrack | null } = { local: null, bot: null }
  // Remote tracks come without a participant, and the transport lists only local tracks.
  client.on(RTVIEvent.TrackStarted, (track: MediaStreamTrack, participant?: Participant) => {
    if (track.kind !== 'audio') {
      return
    }
    tracks = participant?.local === true ? { ...tracks, local: track } : { ...tracks, bot: track }
    dispatch({ type: 'tracks', tracks })
  })
  client.on(RTVIEvent.UserStartedSpeaking, () => {
    dispatch({ type: 'user-speaking', speaking: true, at: Date.now() })
  })
  client.on(RTVIEvent.UserStoppedSpeaking, () => {
    dispatch({ type: 'user-speaking', speaking: false, at: Date.now() })
  })
  client.on(RTVIEvent.BotStartedSpeaking, () => {
    dispatch({ type: 'bot-speaking', speaking: true, at: Date.now() })
  })
  client.on(RTVIEvent.BotStoppedSpeaking, () => {
    dispatch({ type: 'bot-speaking', speaking: false, at: Date.now() })
  })
  client.on(RTVIEvent.UserMuteStarted, () => {
    dispatch({ type: 'mic-held', held: true })
  })
  client.on(RTVIEvent.UserMuteStopped, () => {
    dispatch({ type: 'mic-held', held: false })
  })
  client.on(RTVIEvent.UserInput, (data: UserInputData) => {
    caption({ type: 'user', text: data.text, final: data.final, at: Date.now() })
  })
  client.on(RTVIEvent.BotOutput, (data: BotOutputData) => {
    const progress = data.spoken_progress ?? null
    if (data.will_be_spoken === false || progress === null) {
      return
    }
    caption({ type: 'bot-segment', segment: data.segment_id ?? 0, spoken: progress.accumulated_text, at: Date.now() })
  })
  client.on(RTVIEvent.LLMFunctionCallInProgress, (data: LLMFunctionCallInProgressData) => {
    caption({ type: 'call-started', tool: data.function_name ?? 'tool', callId: data.tool_call_id, at: Date.now() })
  })
  client.on(RTVIEvent.LLMFunctionCallStopped, (data: LLMFunctionCallStoppedData) => {
    const tool = data.function_name ?? 'tool'
    caption({ type: 'call-stopped', tool, callId: data.tool_call_id, cancelled: data.cancelled })
  })
  client.on(RTVIEvent.ServerMessage, (data: unknown) => {
    const parsed = eaActionMessage.safeParse(data)
    if (parsed.success) {
      caption({ type: 'action', action: parsed.data, at: Date.now() })
    }
    const progress = eaProgressMessage.safeParse(data)
    if (progress.success) {
      caption({ type: 'progress', tool: progress.data.tool, text: progress.data.text })
    }
    const wake = eaWakeMessage.safeParse(data)
    if (wake.success) {
      const { enabled, awake, phrase, local } = wake.data
      dispatch({ type: 'wake', wake: { enabled, awake, phrase, local } })
    }
  })
}
