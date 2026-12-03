import { createContext } from 'react'
import type { TranscriptIndex } from '@/lib/transcript'

/** Each shown session start's MCP servers with their later states, by the start's row id. */
export const SessionServersContext = createContext<TranscriptIndex['servers']>(new Map())
