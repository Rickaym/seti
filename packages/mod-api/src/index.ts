import type { ServerModApi } from './server.js'
import type { UiModApi } from './ui.js'

export type {
  AuditDetail,
  Changelog,
  ChangelogEntry,
  ChangelogStatus,
  Disposer,
  FileKind,
  ModCapability,
  ModManifest,
  ModManifestInput,
  ModOauthStatus,
  ModSettingField,
  Preview,
  PreviewStatus,
  PullRequest,
  SetiRelease,
  SetiReleaseNotes,
  SetiUpdate,
  SetiVersion,
  TerminalRef,
  GridLayout,
  WorkspaceGrid,
  Aside,
  DreamLog,
  DreamLogNight,
  DreamLogRun,
  DreamUndoItem,
  DreamNight,
  DreamNowResult,
  NoteCleanupResult,
  NoteCleanupRow,
  NoteCleanups,
  DreamReport,
  DreamRun,
  FrictionAgent,
  FrictionFleetPattern,
  FrictionLedger,
  FrictionPattern,
  FrictionRef,
  AsideAsker,
  AsideList,
  SideChatEvent,
  TaskDisplayStatus,
  AgentColor,
  SubtaskBrief,
  TaskListEntry,
} from '@seti/shared'
export {
  contrast,
  firstText,
  GRID_COLS,
  hexOf,
  listedStatus,
  oklch,
  TERMINAL_NAME_MAX,
  isRecord,
  orNull,
  plainLine,
  previewStatus,
  recordAt,
  rgbOf,
  rgbOfOklch,
  SETI_HOST,
  SETI_HOSTNAMES,
  SIDE_QUESTION_MAX,
  sideChatEvent,
  textAt,
  timeOf,
  type JsonRecord,
  type Lch,
  type Rgb,
} from '@seti/shared'
export type * from './agents.js'
export type * from './server.js'
export type * from './sky.js'
export type * from './kit.js'
export type * from './ui.js'

/**
 * A bundled mod: its manifest, and the halves that run in Seti's server and in its UI. The
 * manifest is the parsed `seti-mod.json`, which Seti validates before any half runs.
 */
export interface ModDefinition {
  manifest: unknown
  server?: (api: ServerModApi) => void | Promise<void>
  ui?: (api: UiModApi) => void | Promise<void>
}

/** Declares a mod; its server and UI halves live in separate files so neither loads the other. */
export const defineMod = <T extends ModDefinition>(definition: T): T => definition
