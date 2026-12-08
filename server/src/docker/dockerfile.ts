/** One instruction of a Dockerfile: its keyword in capitals and the rest of its logical line. */
export interface Instruction {
  keyword: string
  args: string
}

const DIRECTIVE = /^#\s*escape\s*=\s*([\\`])\s*$/i

/** The Dockerfile's instructions, with continuation lines joined and comments left out. */
export function instructions(text: string): Instruction[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const escape =
    lines
      .slice(0, 5)
      .map((line) => DIRECTIVE.exec(line)?.[1])
      .find((char) => char !== undefined) ?? '\\'
  const out: Instruction[] = []
  let pending = ''
  for (const line of lines) {
    if (pending === '' && /^\s*#/.test(line)) {
      continue
    }
    if (pending !== '' && /^\s*#/.test(line)) {
      continue
    }
    const trimmed = line.trimEnd()
    if (trimmed.endsWith(escape)) {
      pending += `${trimmed.slice(0, -1)} `
      continue
    }
    const logical = `${pending}${trimmed}`.trim()
    pending = ''
    if (logical !== '') {
      const [keyword = '', ...rest] = logical.split(/\s+/)
      out.push({ keyword: keyword.toUpperCase(), args: rest.join(' ') })
    }
  }
  if (pending.trim() !== '') {
    const [keyword = '', ...rest] = pending.trim().split(/\s+/)
    out.push({ keyword: keyword.toUpperCase(), args: rest.join(' ') })
  }
  return out
}

/** The words of an instruction: its JSON form's strings, else its words without `--flags`. */
export function words(args: string): string[] {
  const trimmed = args.trim()
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown
      if (Array.isArray(parsed) && parsed.every((entry) => typeof entry === 'string')) {
        return parsed
      }
    } catch {
      // A shell form that starts with a bracket, read as words below.
    }
  }
  return trimmed.split(/\s+/).filter((word) => word !== '' && !word.startsWith('--'))
}

const REMOTE = /:\/\/|^git@|\$/

/** Why an ADD would make the daemon fetch something with the host's network, or null. */
export function addRefusal(args: string): string | null {
  const sources = words(args).slice(0, -1)
  const remote = sources.find((source) => REMOTE.test(source))
  return remote === undefined
    ? null
    : `ADD ${remote}: the daemon would fetch it with this machine's network; use COPY, or fetch in a RUN step`
}

/** Why an image's ONBUILD triggers would fetch with the host's network, or null. */
export function onbuildRefusal(triggers: readonly string[]): string | null {
  for (const trigger of triggers) {
    const [instruction] = instructions(trigger)
    if (instruction?.keyword === 'ADD') {
      const refusal = addRefusal(instruction.args)
      if (refusal !== null) {
        return refusal
      }
    }
  }
  return null
}

const ARG_REF = /\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}|\$([A-Za-z_]\w*)/g

function substitute(text: string, values: ReadonlyMap<string, string>): string | null {
  const missing: string[] = []
  const out = text.replace(
    ARG_REF,
    (all, braced: string | undefined, fallback: string | undefined, bare: string | undefined) => {
      const value = values.get(braced ?? bare ?? '') ?? fallback
      if (value === undefined) {
        missing.push(all)
        return ''
      }
      return value
    },
  )
  return missing.length > 0 ? null : out
}

/** What a Dockerfile builds on and whether it fetches with the host's network. */
export interface DockerfileReading {
  /** Base images by reference, without the build's own stages and `scratch`. */
  bases: string[]
  refusal: string | null
}

function fromImage(args: string, values: ReadonlyMap<string, string>) {
  const parts = words(args)
  const as = parts.findIndex((word) => word.toLowerCase() === 'as')
  return { image: substitute(parts[0] ?? '', values), stage: as === -1 ? undefined : parts[as + 1] }
}

/** Where a Dockerfile's global ARGs, earlier stages and base images collect as it is read. */
interface Reader {
  values: Map<string, string>
  stages: Set<string>
  bases: string[]
}

function readArg(values: Map<string, string>, args: string, buildArgs: Readonly<Record<string, string>>): void {
  const [name = '', value] = (words(args)[0] ?? '').split('=')
  const given = buildArgs[name] ?? value
  if (given !== undefined) {
    values.set(name, given)
  }
}

/** Notes a FROM line's base image; false when Seti cannot tell which image it names. */
function readFrom({ values, stages, bases }: Reader, args: string): boolean {
  const { image, stage } = fromImage(args, values)
  if (image === null) {
    return false
  }
  if (image.toLowerCase() !== 'scratch' && !stages.has(image.toLowerCase())) {
    bases.push(image)
  }
  if (stage !== undefined) {
    stages.add(stage.toLowerCase())
  }
  return true
}

const fetchRefusal = (keyword: string, args: string) => {
  if (keyword === 'ADD') {
    return addRefusal(args)
  }
  return keyword === 'ONBUILD' ? onbuildRefusal([args]) : null
}

/**
 * Reads a Dockerfile for the classic builder: its base images with the global ARG defaults and
 * the build's args, and a refusal for an ADD or ONBUILD ADD that fetches a URL.
 */
export function readDockerfile(text: string, buildArgs: Readonly<Record<string, string>>): DockerfileReading {
  const reader: Reader = { values: new Map(), stages: new Set(), bases: [] }
  let seenFrom = false
  let refusal: string | null = null
  for (const { keyword, args } of instructions(text)) {
    if (keyword === 'ARG' && !seenFrom) {
      readArg(reader.values, args, buildArgs)
    }
    if (keyword === 'FROM') {
      seenFrom = true
      if (!readFrom(reader, args)) {
        return { bases: reader.bases, refusal: `FROM ${args}: Seti could not read the image it names` }
      }
    }
    refusal ??= fetchRefusal(keyword, args)
  }
  return { bases: reader.bases, refusal }
}
