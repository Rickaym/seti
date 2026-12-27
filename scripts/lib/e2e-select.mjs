import { importerLevels } from './e2e-graph.mjs'
import { specsUsing } from './e2e-support.mjs'

/** @typedef {import('./impact-map.mjs').ImpactMap} ImpactMap */
/** @typedef {import('./e2e-statements.mjs').Reach} Reach */

/**
 * @typedef {object} Change
 * @property {string} path
 * @property {'added' | 'modified' | 'deleted'} status
 * @property {boolean} topLevel a UI change reaches a value its importers read on import
 * @property {Reach | null} reach what a support change reaches; null when the whole file counts
 */

/**
 * @typedef {object} Inputs
 * @property {Change[]} changes
 * @property {ImpactMap | null} map
 * @property {string | null} stale why the map cannot be used, or null when it can
 * @property {Change[]} drift the changes between the map's commit and the base
 * @property {string[]} specs every spec file on disk
 * @property {Map<string, Set<string>>} uiImporters
 * @property {Map<string, Set<string>>} e2eImporters
 * @property {Map<string, string[]>} e2eSources each e2e file's lines
 * @property {Record<string, string[]>} overrides changed path, or folder ending in /, to specs
 * @property {string[]} smoke
 */

/**
 * @typedef {object} Reason
 * @property {string} file
 * @property {string} rule
 * @property {string[]} specs
 * @property {boolean} everything
 */

/** @typedef {{ all: boolean, specs: string[], reasons: Reason[] }} Selection */

/** A file at least this share of the specs reach is global: its change runs every spec. */
export const GLOBAL_SHARE = 0.75

/**
 * @param {number} count specs that reach a file
 * @param {number} total specs in the map or on disk
 * @returns {boolean}
 */
export const isGlobal = (count, total) => count >= GLOBAL_SHARE * total

/** Paths no browser spec reaches: they leave the selection as it is. */
const OUTSIDE = [
  /^(docs|site|ea|deploy|eslint)\//,
  /^android\/(?!app\/src\/main\/res\/)/,
  /^scripts\/(?!ci-|e2e-|build-demo\.mjs$|install-steps\.sh$|lib\/)/,
  /^[^/]+\.md$/,
  /^(LICENSE|\.dockerignore|\.editorconfig|\.gitleaks\.toml|\.gitignore)$/,
  /^(\.prettierrc\.json|\.prettierignore|knip\.json|eslint\.config\.js|commitlint\.config\.js)$/,
]

/** @type {[RegExp, string][]} Paths whose change can reach any spec. */
const EVERYWHERE = [
  [/^(server|shared|mods|packages)\//, 'server, shared, mod and package code can reach any flow'],
  [/^\.github\//, 'workflows and actions decide how every spec runs'],
  [/^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig[^/]*\.json|\.nvmrc|\.npmrc)$/, 'build files'],
  [/^scripts\//, 'the build, the demo and this selection'],
  [/^android\//, 'a phone spec reads the Android theme'],
  [/^ui\/(?!src\/)/, 'UI build config, index.html, the service worker and public files'],
  [/^ui\/src\/.*\.css$/, 'stylesheets apply to every page'],
  [/^ui\/src\/(main|App)\.tsx$/, 'the app entry'],
  [/^ui\/src\/(components\/(ui|theme)|styles)\//, 'shared components, theme tokens and styles'],
  [/^e2e\/(playwright\.config\.ts|package\.json|tsconfig\.json|fixtures\/)/, 'suite config and fixtures'],
  [/^e2e\/tests\/support\/media\//, 'media the fakes play'],
]

/** A manifest or lockfile anywhere, even in a folder no spec reaches, runs every spec. */
const MANIFEST = /(^|\/)(package\.json|pnpm-lock\.yaml|[^/]+\.lock)$/

/** e2e files no browser spec runs. */
const NOT_IN_SUITE = /^e2e\/(screenshots\/|pilot\/|screenshots\.config\.ts$|shard-times\.json$|impact-[^/]+\.json$)/
const SPEC = /^e2e\/tests\/([^/]+\.spec\.ts)$/
const SUPPORT = /^e2e\/tests\/support\/.+\.ts$/
const UI_TEST = /^ui\/src\/.*\.test\.tsx?$/

/**
 * @param {string} file
 * @param {string} rule
 * @param {string[]} [specs]
 * @returns {Reason}
 */
const reason = (file, rule, specs = []) => ({ file, rule, specs, everything: false })

/**
 * @param {string} file
 * @param {string} rule
 * @returns {Reason}
 */
const everything = (file, rule) => ({ file, rule, specs: [], everything: true })

/**
 * Specs that ran the nearest importers of a UI file that any spec ran, for a file whose own
 * coverage cannot tell: new, never run, or changed in top-level code its importers read.
 * @param {string} file
 * @param {Inputs} inputs
 * @param {ImpactMap} map
 * @returns {Reason}
 */
function byImporters(file, inputs, map) {
  for (const level of importerLevels(file, inputs.uiImporters)) {
    const ran = level.flatMap((importer) => {
      const specs = map.files.get(importer)
      return specs === undefined || specs.size === 0 ? [] : [{ importer, specs }]
    })
    const global = ran.find(({ specs }) => isGlobal(specs.size, map.specs.length))
    if (global !== undefined) {
      const share = `${String(global.specs.size)} of ${String(map.specs.length)}`
      return everything(file, `imported by ${global.importer}, which ${share} specs run`)
    }
    if (ran.length > 0) {
      const via = ran.map(({ importer }) => importer).join(', ')
      return reason(
        file,
        `through its importers ${via}`,
        ran.flatMap(({ specs }) => [...specs]),
      )
    }
  }
  return everything(file, 'no spec runs it or anything that imports it')
}

/**
 * Adds the specs of direct importers that changed since the map was built: such an importer may
 * now call the file from places the map has not seen.
 * @param {Reason} own
 * @param {Inputs} inputs
 * @param {ImpactMap} map
 * @returns {Reason}
 */
function withMovedImporters(own, inputs, map) {
  const drifted = new Set(inputs.drift.map((change) => change.path))
  const moved = [...(inputs.uiImporters.get(own.file) ?? [])].filter((importer) => drifted.has(importer))
  const specs = moved.flatMap((importer) => [...(map.files.get(importer) ?? [])])
  if (moved.length === 0) {
    return own
  }
  const global = moved.find((importer) => isGlobal(map.files.get(importer)?.size ?? 0, map.specs.length))
  if (global !== undefined) {
    return everything(own.file, `its importer ${global} changed since the map was built, and most specs run it`)
  }
  const rule = `${own.rule}, and of its importers changed since the map: ${moved.join(', ')}`
  return reason(own.file, rule, [...own.specs, ...specs])
}

/**
 * @param {Change} change
 * @param {Inputs} inputs
 * @returns {Reason}
 */
function uiReason(change, inputs) {
  const { map } = inputs
  if (map === null || inputs.stale !== null) {
    return everything(change.path, inputs.stale ?? 'no impact map')
  }
  const ran = map.files.get(change.path)
  if (change.status === 'deleted') {
    return reason(change.path, 'deleted; the specs that ran it', [...(ran ?? [])])
  }
  if (ran !== undefined && isGlobal(ran.size, map.specs.length)) {
    return everything(change.path, `global: ${String(ran.size)} of ${String(map.specs.length)} specs run it`)
  }
  if (ran === undefined || ran.size === 0) {
    return byImporters(change.path, inputs, map)
  }
  if (!change.topLevel) {
    return withMovedImporters(reason(change.path, 'the specs that ran its functions', [...ran]), inputs, map)
  }
  const wider = byImporters(change.path, inputs, map)
  if (wider.everything) {
    return wider
  }
  return reason(change.path, `top-level code: the specs that ran it, and ${wider.rule}`, [...ran, ...wider.specs])
}

/**
 * @param {Change} change a change to a support file
 * @param {Inputs} inputs
 * @returns {string[]} the specs that use what it changed, directly or through other helpers
 */
function specsOfSupport(change, inputs) {
  if (change.status !== 'modified' || change.reach === null) {
    return importerLevels(change.path, inputs.e2eImporters)
      .flat()
      .map((importer) => SPEC.exec(importer)?.[1])
      .filter((spec) => spec !== undefined)
  }
  return specsUsing(change.path, change.reach, inputs.e2eImporters, inputs.e2eSources)
}

/**
 * Specs whose own file or imported helpers changed since the map was built, so the map's record
 * of what they run may be out of date.
 * @param {Inputs} inputs
 * @returns {Reason | null}
 */
function driftReason(inputs) {
  /** @type {Set<string>} */
  const specs = new Set()
  for (const change of inputs.drift) {
    const spec = SPEC.exec(change.path)?.[1]
    if (spec !== undefined) {
      specs.add(spec)
    } else if (SUPPORT.test(change.path) && change.status !== 'deleted') {
      specsOfSupport(change, inputs).forEach((each) => specs.add(each))
    }
  }
  if (specs.size === 0) {
    return null
  }
  const why = 'specs or the helpers they import changed since the map was built'
  if (isGlobal(specs.size, inputs.specs.length)) {
    return everything('(map)', `${String(specs.size)} ${why}`)
  }
  return reason('(map)', why, [...specs])
}

/**
 * Specs that use what a support change reaches, directly or through other support files.
 * @param {Change} change
 * @param {Inputs} inputs
 * @returns {Reason}
 */
function supportReason(change, inputs) {
  if (change.status === 'deleted') {
    return reason(change.path, 'a deleted helper; its importers changed too')
  }
  if (specsOfSupport({ ...change, reach: null }, inputs).length === 0) {
    return everything(change.path, 'no spec imports it, so the server or a fake loads it')
  }
  const specs = specsOfSupport(change, inputs)
  const what = change.reach === null ? 'import it' : 'use what it changed'
  if (isGlobal(specs.length, inputs.specs.length)) {
    return everything(change.path, `global: ${String(specs.length)} of ${String(inputs.specs.length)} specs ${what}`)
  }
  return reason(change.path, `the specs that ${what}`, specs)
}

/**
 * @param {Change} change
 * @param {Inputs} inputs
 * @returns {Reason | null} null when the file reaches no browser spec
 */
function reasonFor(change, inputs) {
  const file = change.path
  const spec = SPEC.exec(file)?.[1]
  if (spec !== undefined) {
    return reason(
      file,
      change.status === 'deleted' ? 'a deleted spec' : 'a changed spec runs itself',
      change.status === 'deleted' ? [] : [spec],
    )
  }
  if (MANIFEST.test(file)) {
    return everything(file, 'a package manifest or lockfile')
  }
  if (NOT_IN_SUITE.test(file) || UI_TEST.test(file) || OUTSIDE.some((pattern) => pattern.test(file))) {
    return null
  }
  for (const [pattern, why] of EVERYWHERE) {
    if (pattern.test(file)) {
      return everything(file, why)
    }
  }
  if (SUPPORT.test(file)) {
    return supportReason(change, inputs)
  }
  if (file.startsWith('ui/src/')) {
    return uiReason(change, inputs)
  }
  return everything(file, 'a path this selection does not know')
}

/**
 * @param {Change} change
 * @param {Record<string, string[]>} overrides
 * @returns {Reason[]}
 */
function overridesFor(change, overrides) {
  return Object.entries(overrides)
    .filter(([key]) => key === change.path || (key.endsWith('/') && change.path.startsWith(key)))
    .map(([key, specs]) => reason(change.path, `always together with ${key} (e2e/impact-overrides.json)`, specs))
}

/**
 * The browser specs a change can affect, with the reason for each choice.
 * @param {Inputs} inputs
 * @returns {Selection}
 */
export function selectSpecs(inputs) {
  const reasons = inputs.changes.flatMap((change) => {
    const own = reasonFor(change, inputs)
    return [...(own === null ? [] : [own]), ...overridesFor(change, inputs.overrides)]
  })
  const readsMap = reasons.some((each) => each.file.startsWith('ui/src/') && !each.everything)
  const drifted = readsMap ? driftReason(inputs) : null
  if (drifted !== null) {
    reasons.push(drifted)
  }
  if (reasons.some((each) => each.everything)) {
    return { all: true, specs: [...inputs.specs].sort((a, b) => a.localeCompare(b)), reasons }
  }
  const onDisk = new Set(inputs.specs)
  const chosen = new Set(reasons.flatMap((each) => each.specs))
  if (reasons.length > 0) {
    const mapped = new Set(inputs.map?.specs ?? [])
    const unmapped = inputs.specs.filter((spec) => !mapped.has(spec))
    reasons.push(reason('(smoke)', 'the smoke set runs whatever changed', inputs.smoke))
    if (unmapped.length > 0) {
      reasons.push(reason('(map)', 'specs the impact map has not seen yet', unmapped))
    }
    for (const spec of [...inputs.smoke, ...unmapped]) {
      chosen.add(spec)
    }
  }
  const specs = [...chosen].filter((spec) => onDisk.has(spec)).sort((a, b) => a.localeCompare(b))
  return { all: false, specs, reasons }
}

/** Shards of a full run: with three workers each, about eleven minutes of tests per shard. */
const FULL_SHARDS = { inline: 8, split: 4 }

/**
 * Shards for a selection: enough that each holds about `budget` seconds of measured spec time.
 * Phone specs run in both phone projects; split shards rerun the desktop specs in split mode.
 * @param {Selection} selection
 * @param {Record<string, number>} times seconds per `<project> <spec>`, as e2e/shard-times.json
 * @param {number} budget
 * @returns {{ inline: number, split: number, seconds: { inline: number, split: number } }}
 */
export function planShards(selection, times, budget) {
  const known = Object.values(times)
  const fallback = known.length === 0 ? 10 : known.reduce((sum, value) => sum + value, 0) / known.length
  const time = (/** @type {string} */ key) => times[key] ?? fallback
  const phones = selection.specs.filter((spec) => spec.endsWith('phone.spec.ts'))
  const desktops = selection.specs.filter((spec) => !spec.endsWith('phone.spec.ts'))
  const desktop = desktops.reduce((sum, spec) => sum + time(`desktop ${spec}`), 0)
  const phone = phones.reduce((sum, spec) => sum + time(`iphone-15 ${spec}`) + time(`pixel-7 ${spec}`), 0)
  const seconds = { inline: Math.round(desktop + phone), split: Math.round(desktop) }
  if (selection.all) {
    return { ...FULL_SHARDS, seconds }
  }
  /** Whole spec files go to one shard each, so a shard never outnumbers the files it splits. */
  const count = (/** @type {number} */ total, /** @type {number} */ files, /** @type {number} */ most) =>
    files === 0 ? 0 : Math.min(most, files, Math.max(1, Math.ceil(total / budget)))
  return {
    inline: count(seconds.inline, desktops.length + 2 * phones.length, FULL_SHARDS.inline),
    split: count(seconds.split, desktops.length, FULL_SHARDS.split),
    seconds,
  }
}
