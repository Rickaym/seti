/** Files that hold keys or credentials whatever folder they are in. */
const SECRET_FILES = [
  /^\.env(?:\.[\w-]{1,64})?$/i,
  /^[\w-]{1,64}\.env$/i,
  /^(?:\.envrc|[._]netrc|\.pgpass|\.npmrc|\.pypirc|\.git-credentials|kubeconfig|\.my\.cnf|\.vault-token)$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /\.(?:pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/i,
]
/** Env files that only show which names to fill in, and certificates, which are public. */
const PUBLIC_FILE = /^(?:\.env\.(?:example|sample|template|dist)|(?:full)?chain\.pem|cert\.pem)$/i
/** Files of a known tool that keep its token, by their last two path parts. */
const TOOL_SECRETS = /^(?:gh\/hosts\.ya?ml|\.docker\/config\.json|\.claude\/\.credentials\.json)$/i
const secretFile = (name: string) => !PUBLIC_FILE.test(name) && SECRET_FILES.some((rule) => rule.test(name))

/** Folders that hold nothing but keys or credentials, Seti's own among them. */
const SECRET_HOME = /^(?:\.aws|\.ssh|\.gnupg|\.kube)$/i
/** Files in those folders that hold no secret. */
const HOME_PUBLIC = /^(?:config|known_hosts(?:\.old)?|[\w.-]{1,64}\.pub)$/i
const SECRET_FOLDER = /^(?:credentials|dev-credentials|secrets)$/i
const SECRET_WORDS = [
  'token',
  'secret',
  'credentials?',
  'passw(?:or)?d',
  'api[-_]?key',
  'private[-_]?key',
  'service[-_]?account',
]
/** A secret word as a whole word, so `tokenizer` and `tokens` are not one. */
const SECRET_WORD = new RegExp(`(?<![a-z])(?:${SECRET_WORDS.join('|')})(?![a-z])`, 'i')
const DATA_EXTENSION = /^[^.]+(?:\.(?:txt|json|ya?ml|toml|ini|cfg|conf|env|token|secret|key))?$/i
/** Folders of code, programs, docs and tests, named for what they do rather than for secrets. */
const CODE_FOLDER = /^(?:src|lib|bin|sbin|scripts?|test|tests|__tests__|spec|packages|node_modules|docs)$/
/** A path that starts like a web route rather than a file. */
const ROUTE = /^\/(?:api|oauth2?|v\d{1,2})\//i

/** A token without the sentence punctuation after it. */
export function bare(token: string): string {
  let end = token.length
  while (end > 0 && '.:!?'.includes(token.charAt(end - 1))) {
    end -= 1
  }
  return token.slice(0, end)
}

/** A secret-named data file outside code folders, such as `gh-token` or `.credentials.json`. */
const namedData = (last: string) => {
  const name = last.replace(/^\./, '')
  return SECRET_WORD.test(name) && DATA_EXTENSION.test(name)
}

/** A word that only reads like a path: a package, a URL, a web route or a bare `.env`. */
const notAFile = (word: string) => word.startsWith('@') || word.includes('://') || ROUTE.test(word) || word === '.env'

/** A file that holds keys wherever it is, unless it is a certificate in a `certs` folder. */
function keyFile(parts: readonly string[], last: string, pathLike: boolean): boolean {
  const certificate = /\.pem$/i.test(last) && parts.includes('certs')
  return !certificate && last.length > 1 && secretFile(last) && (pathLike || last.startsWith('id_'))
}

/** A path inside a folder of keys, or a secret-named data file in a credentials folder. */
function inSecretFolder(parts: readonly string[], last: string): boolean {
  if (parts.some((part) => CODE_FOLDER.test(part))) {
    return false
  }
  if (parts.some((part) => SECRET_HOME.test(part))) {
    return !HOME_PUBLIC.test(last)
  }
  return parts.slice(0, -1).some((part) => SECRET_FOLDER.test(part)) || namedData(last)
}

/** True for a path that names a file or folder holding keys, tokens or credentials. */
export function credentialPath(token: string): boolean {
  const word = bare(token)
  if (notAFile(word)) {
    return false
  }
  const parts = word.split('/').filter((part) => part !== '' && part !== '~')
  const last = parts.at(-1) ?? ''
  const pathLike = word.includes('/') || /^[~.]/.test(word) || /\.\w+$/.test(word)
  if (TOOL_SECRETS.test(parts.slice(-2).join('/')) || keyFile(parts, last, pathLike)) {
    return true
  }
  return pathLike && inSecretFolder(parts, last)
}
