# Mods

TLDR: Seti takes three tiers of mods. A theme mod adds colours and nothing else. A bundled mod is
Seti's own reviewed code in `mods/<id>/`, shipped in the build. A third-party mod is a folder or a
git repository the user installs; its logic runs in a locked-down QuickJS sandbox outside Seti's
process, its views run in sandboxed frames, and it reaches Seti only through the capabilities the
user granted. This guide covers third-party mods first, then bundled and theme mods. What a mod may
and may not do is in [section 17 of the protocol](protocol.md#17-mods); this guide is how to build
one for Seti.

## Integrations

Open Settings, Integrations to connect services and manage optional tools. The bundled
[Gmail attachment](../mods/gmail-attachments/README.md) and [Slack thread](../mods/native-slack/README.md)
mods start disabled. Their host implementations ship with Seti.

Seti automatically manages verified Gmail and Slack endpoints, marked personal Slack clients
and host-approved WhatsApp bridges. Each moves out of the custom MCP server list. Local and
project servers stay separate, even when they share an account name.

Use **Connection details** for tools, default access and host approval. Open an agent's **Access**
settings to review or change its grants. The existing runtime definitions, credentials, tool
names and webhooks stay in place. There is no second sign-in or copy of the credentials.
Disabling replies leaves follows intact.

### Trying native tools

In **Connection details**, expand **Native tool list** to review coverage. **Use native tools**
switches eligible sandboxed agents on their next session. Assign the account explicitly
to the agent or its credential first. A default alone does not grant access. Keep the
original connection and any bridge or webhook in place. **Restore connector tools**
reverses this choice without rewriting permissions or follows.

- Gmail needs a signed-in Google account with the Gmail API enabled for its OAuth project.
  The native selection covers search, labels, message and thread reads, and approved threaded
  replies. Enable the separate attachment mod to save files. New messages and draft operations
  still need connector tools. Switching also changes the reader for existing Gmail follows.
- WhatsApp needs the paired local bridge and a verified host grant. The native selection
  covers chats, contacts, message lookup, text replies, reactions and read receipts. Media
  and transcription still need connector tools.
- Slack uses the separate [Slack mod](../mods/native-slack/README.md) with a dedicated token
  and per-agent channel grants. History and file downloads each have their own switch.
  Keep the existing client for search, sends and reactions and keep the Events webhook for replies.

### Returning to manual management

To reverse the move, choose **Connection details** and **Switch to manual**. This returns the
server to MCP servers and permits removal of its backing configuration or plugin. Choose
**Manage in Integrations** to undo the switch. Switching management preserves access and
history. Deleting the underlying configuration can interrupt agent tools and delivery.
A changed command or endpoint requires a new management decision.

For WhatsApp, start the bridge and choose Check phone link. Seti recognizes the standard
local installation and verifies the running bridge before using its private token. For a
custom deployment, in the trusted host stdio
configuration, set `WHATSAPP_API_URL` to an explicit loopback endpoint such as
`http://127.0.0.1:8080/api` and `WHATSAPP_BRIDGE_TOKEN` to the matching bearer token. Enable Host
only for a command you trust. Check the connection in Integrations to see a fresh QR code when
pairing is available. Closing the dialog stops polling. Reconnect affects the selected bridge.

For separately distributed sandboxed integrations, see the [signing guide](../server/src/mods/package/SIGNING.md).

## Building a third-party mod

A third-party mod is a package of plain files: a `seti-mod.json` manifest, an optional `logic.js`
that Seti runs one event at a time in a sandbox, optional HTML pages that Seti shows in sandboxed
frames, and optional theme token files. It never runs inside Seti's process or its UI, and every
call it makes into Seti is checked against what the user granted at install. Install stays behind
Developer mode in Settings, Mods until third-party mods have had an independent security review.

The worked example is `e2e/fixtures/mods/kitchen-sink/`, which uses every capability and every
point a third-party mod may use but messaging adapters, which `e2e/fixtures/mods/relay-adapter/`
shows. `e2e/fixtures/mods/hostile-view/` and `e2e/fixtures/mods/hostile-logic/` try every way out
of the sandbox, and Seti's tests check that each one fails.

### Start from the template

```sh
pnpm mod new linear-issues   # copies packages/mod-api/template into ./linear-issues
cd linear-issues && pnpm install
pnpm mod build               # bundles src/logic.ts into logic.js
pnpm mod test                # builds, then runs the mod's tests with Vitest
pnpm mod check               # validates the package as Seti will and prints its consent copy
pnpm mod dev .               # loads the folder into the Seti on this machine as a dev mod
```

The template holds `seti-mod.json`, `src/logic.ts`, `test/logic.test.ts`, `package.json` (with
`@seti/mod-api`, `esbuild`, `typescript` and `vitest` as dev dependencies), `tsconfig.json` and a
`README.md`. `pnpm mod build` bundles everything into one ES module and fails on any `node:` import,
since nothing exists inside Seti to import. `pnpm mod check` prints the content hash, the size and
the exact lines the user reads on the consent screen. Seti never runs a package's install scripts
and never reads its `node_modules`.

### The package

Seti reads only the files the manifest names, from a folder on the Seti host or from an https git
repository at a commit, tag or branch:

| File                                   | Rule                                                                  |
| -------------------------------------- | --------------------------------------------------------------------- |
| `seti-mod.json`                        | Required, at most 64 KB, a valid manifest for the third-party tier    |
| `main`, such as `logic.js`             | One UTF-8 ES module, at most 512 KB, ending in `.js`, with no imports |
| `views[].entry`, `fileViewers[].entry` | Self-contained `.html` pages, at most 512 KB each and 8 in all        |
| `themes[].tokens`                      | A `.css` file of theme tokens, at most 64 KB, under the token rules   |
| `README.md`, `LICENSE`, `CHANGELOG.md` | Optional, at most 64 KB each, shown as plain text                     |

A package is at most 2 MB in all. Paths are plain ASCII, relative, with `/` between folders and no
`.` or `..` parts, and never inside `node_modules`. A folder may not reach a listed file through a
symlink or a hard link, and a git tree may not hold a symlink or a submodule. The logic bundle may
not use `import` in any form, nor `export ... from`. A page may not load a script from a file
(`<script src>`), use an inline event handler such as `onclick`, a `javascript:` URL,
`<meta http-equiv>`, `<base>` or `<link>`; every script is inline, and a view cannot add a script,
link or frame element at run time.

Each version is pinned to a SHA-256 over its files, shown as `sha256:` and 12 hex digits. Seti keeps
the files in its database and hashes them again before the mod starts, so a version whose files
changed stays off.

### The manifest

```json
{
  "id": "linear-issues",
  "name": "Linear issues",
  "version": "0.1.0",
  "seti": "^1.8",
  "author": "Your name",
  "description": "Links agents to Linear issues.",
  "main": "logic.js",
  "capabilities": [{ "name": "net.fetch", "hosts": ["api.linear.app"] }, { "name": "storage" }],
  "activation": ["onCommand"],
  "contributes": {
    "commands": [{ "id": "link-issue", "title": "Link issue", "for": ["palette", "view", "ea"] }]
  }
}
```

Everything a mod adds is named `<mod>.<name>`, so it never shadows Seti or another mod. A
third-party mod may use these contribution points:

| Point               | What it adds                                                                     |
| ------------------- | -------------------------------------------------------------------------------- |
| `settings`          | A settings page Seti draws from the schema; logic reads the values               |
| `commands`          | Actions with typed arguments for the palette, the EA, agents and the mod's views |
| `slashCommands`     | Composer commands that run one of its commands                                   |
| `channelSources`    | Webhook sources whose deliveries its logic reads; poller templates are not open  |
| `views`             | A sandboxed page in a `section`, an `agentTab` or the `sidePanel`                |
| `fileViewers`       | A sandboxed page for file extensions Seti does not know                          |
| `statusBar`         | Status bar items whose text its logic sets                                       |
| `notifications`     | Notification kinds, each with the user's own switch                              |
| `contextProviders`  | Fixed text added to agents' instructions, with the `agents.context` capability   |
| `themes`            | Token sets, under the token rules below                                          |
| `auditKinds`        | Audit records of its own, as `mod.<id>.<kind>`                                   |
| `schedules`         | Runs every 5 minutes to 1 day                                                    |
| `taskEvents`        | Agent events it hears, with the `tasks.read` capability                          |
| `messagingAdapters` | The sends of a messaging service, with `messaging.adapter`; see below            |

A boolean setting may name up to 10 keys of the mod's own storage in `forgets`, such as
`"forgets": ["self"]`. When the setting is saved off, from its settings page, the API or the
settings document, and whether the mod runs or not, Seti records the settings change and then
deletes those keys, whatever they hold. The audit log names the keys that went
(`mod.data_forgotten`), or the ones it could not delete (`mod.data_forget_failed`, and the save
answers 500), never their values, and whoever saved it: the user, the EA or an agent. The EA and
agents at Full may save it wherever they may change the mod at all, so declare `forgets` only on
data a delegate may make the mod drop, or make the mod the user's alone.

Routes, public paths, input hooks, shortcuts, status markers, agent accents, styles, host proxies,
PR decorators, fence renderers, transcript blocks and PR chips stay with the mods Seti ships. A third-party command binds no key
chord, and a third-party file viewer cannot take Seti's own file kinds, serve pages or sit behind a
settings switch. Seti also refuses a third-party manifest that:

- sets `defaultEnabled` (an installed mod stays off until the user's consent), sets `required`
  (which only mods Seti ships may set) or names `onStartup`;
- takes a reserved id (`seti`, `core`, `system`, `mod`, `mods`, the group chat's reserved handles
  such as `ea` and `user`, or the id of a mod Seti ships), or the name Seti, EA or Executive
  Assistant;
- asks for `seti.version`, `tasks.ask` or `workspaces.layout`, which are for bundled mods;
- names an `activation` event with nothing to fire it, or declares something without its event:
  `onCommand` goes with `commands`, `onWebhook` with webhook `channelSources`, `onSchedule` with
  `schedules`, `onTaskEvent` with `taskEvents` and `onMessaging` with `messagingAdapters`, and
  each needs `main`.

Hosts in `net.fetch`, `connection` and `messaging.adapter` are names, never IP addresses, local
names or Seti's own hostnames. A wildcard is allowed only as `*.<registrable domain>`, so
`*.example.com` passes while `*.github.io` and `*.co.uk` are refused.

### Capabilities

The user grants every capability at install, and Seti writes the consent copy, never the mod.

| Capability          | Scope                                                                                | What the user reads, for example                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `tasks.read`        | `agents`: handles or `role:<name>`; none means every agent                           | Reads @builder: status, PRs and transcripts. Direct messages stay hidden.                                                                       |
| `tasks.manage`      | `actions` from `rename`, `pin`, `set_color`, `link_pr`, `unlink_pr`, `start`, `stop` | Renames and pins agents and links their PRs. Asks you before it starts an agent.                                                                |
| `chat.post`         | `public`, `direct` or both                                                           | Posts in the group chat as Linear, and messages one agent directly.                                                                             |
| `files.read`        | `agents` and relative `paths` globs                                                  | Reads files matching notes/\*\*/\*.md in the folders of @builder. Never keys, credentials or .env files.                                        |
| `net.fetch`         | `hosts`, on HTTPS port 443                                                           | Sends and receives data with api.linear.app. It can send what it reads there.                                                                   |
| `connection`        | `variable` and `hosts`, bound to one of the user's connections                       | Uses your LINEAR_API_KEY connection with api.linear.app. It never sees the key, and it can send what it reads there.                            |
| `storage`           | its own data                                                                         | Keeps up to 1 MB of its own data in Seti.                                                                                                       |
| `notify`            | its declared notification kinds                                                      | Sends you notifications: Issue updated.                                                                                                         |
| `agents.context`    | `agents`                                                                             | Adds text of its own to the instructions of @builder, with the exact text quoted.                                                               |
| `messaging.adapter` | `hosts` its remote adapters may claim; none for adapters only you choose             | Describes the sends of MCP servers at chat.example.com, and of any server you choose for it, on their requests. Every send still waits for you. |

`files.read` globs use only `*`, `**` and `?`, and never cover `.env`, `.git` or key files; `**`
alone is refused, so name the files, such as `notes/**/*.md`. A `connection` capability works only
with a connection whose header Seti sets, such as `Authorization: Bearer`. The consent screen also
warns, for any mod with a view, that its scripts can reach the internet through WebRTC, and for a
wildcard host, that it reaches every subdomain.

### Logic

`logic.js` exports one object of handlers by default. `defineLogic` from `@seti/mod-api/logic`
types it and disappears in the bundle.

```ts
import { defineLogic } from '@seti/mod-api/logic'

export default defineLogic({
  commands: {
    'link-issue': async (args, ctx, seti) => {
      const response = await seti.fetch('https://api.linear.app/graphql', {
        connection: 'LINEAR_API_KEY',
        method: 'POST',
        body: JSON.stringify({ query: '{ viewer { id } }' }),
      })
      await seti.storage.set('last', await response.json())
      return { text: 'Linked' }
    },
  },
  webhooks: { linear: async (delivery) => ({ title: 'Issue changed', kind: 'issue.updated' }) },
  schedules: { digest: async (tick, ctx, seti) => seti.chat.post('Daily digest') },
  taskEvents: async (event, ctx, seti) => seti.storage.set('last-event', event),
})
```

Each handler gets its input, a frozen `ctx` of `{ eventId, mod: { id, version }, caller, agentId? }`
and the `seti` object. `caller` is `user`, `ea`, `agent`, `view`, `webhook`, `schedule`, `task`,
`messaging` or `user-allowed`; it is for the mod's own information, and grants never depend on it.

| Event        | Fired by                                                                | Input                                       | Output                                    |
| ------------ | ----------------------------------------------------------------------- | ------------------------------------------- | ----------------------------------------- |
| `commands`   | The palette, a slash command, the EA, an agent's tool, the mod's views  | The arguments, checked against the manifest | The result; `{ text }` is what people see |
| `webhooks`   | A delivery to a channel of the source, after Seti checked its signature | `{ sourceId, headers, body, receivedAt }`   | One event, or `null` to ignore it         |
| `schedules`  | Every `every` (`5m` to `1d`), started up to 10% late                    | `{ scheduleId, since, now }`                | Ignored                                   |
| `taskEvents` | An agent the `tasks.read` filter covers                                 | `{ type, taskId, at }`                      | Ignored                                   |
| `messaging`  | A call of a server its adapter covers, to word its request              | `{ tool, input }`                           | Which arguments are the send's parts      |

A webhook's `body` is the delivery's JSON as text, and its `headers` hold only `content-type`,
`user-agent` and `x-` headers, never the signature header or one whose name mentions a signature,
token, secret, auth, a cookie or a key. The event it returns is
`{ title, body?, url?, kind?, severity? }`, with a title of at most 200 characters, a body of at
most 2000 and a severity of `info`, `success`, `warning` or `critical`; Seti names the mod as its
source, redacts credentials and routes it like any channel event. When the mod's queue is full the
sender gets 503 and tries again. A schedule starts only after its last run ended, and `since` is
when that run started (null the first time). Task events are `turn_finished`, `needs_you`,
`status_changed`, `pr_linked` and `pr_merged`, and carry only ids; the handler reads more through
`seti.tasks`.

Every call on `seti` is one request to Seti, which checks it as the mod, within the grants:

| Call                                                                                           | Needs                                               |
| ---------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `settings.get()`                                                                               | nothing; the user's values with defaults            |
| `storage.get(key)`, `keys(prefix?)`, `set(key, value)`, `delete(key)`                          | `storage`                                           |
| `log(...values)`                                                                               | nothing; the mod's own log in Settings              |
| `audit(kind, summary, detail?)`                                                                | a kind in `auditKinds`                              |
| `notify(kind, { title, body, url? })`                                                          | `notify`, a kind in `notifications`                 |
| `fetch(url, init?)`                                                                            | `net.fetch`, or `connection` with `init.connection` |
| `tasks.list({ status?, limit? })`, `get(id)`, `transcript(id, { limit?, before? })`, `prs(id)` | `tasks.read`                                        |
| `tasks.rename`, `pin`, `setColor`, `linkPr`, `unlinkPr`                                        | `tasks.manage` with that action                     |
| `tasks.start({ title, prompt })`, `tasks.stop(id)`                                             | `tasks.manage` with that action; asks the user      |
| `chat.post(text)`, `chat.post(text, { to })`                                                   | `chat.post` with `public`, or `direct`              |
| `files.list(agentId, dir)`, `files.read(agentId, path)`                                        | `files.read`                                        |
| `statusBar.set(item, { text })`                                                                | an item in `statusBar`                              |

`fetch` answers `{ status, ok, url, headers, text(), json() }`, where `text()` and `json()` return
promises and `headers.get(name)` reads a header. With `connection`, Seti adds the key on its own
server, replaces any header of that name the mod set, and redacts the key from everything that comes
back. `files.read` answers `{ path, size, text }` for text files with credentials redacted, and an
agent outside the filter answers as if it did not exist. Posts carry the mod as their author and
are labelled as the mod's wherever agents read them. A public post mentions no one, so `@` handles
in it are refused; reach one agent with a direct message instead.

A refused or failed call throws an `Error` whose `code` says why:

| Code      | Meaning                                            |
| --------- | -------------------------------------------------- |
| `denied`  | Not granted, outside the scope, or not declared    |
| `invalid` | The arguments do not fit                           |
| `limit`   | A cap was reached, such as size or rate            |
| `asked`   | The call waits for the user                        |
| `failed`  | The call reached Seti or the host and failed there |
| `busy`    | The mod's queue is full; try again                 |

Each event gets a fresh engine, so module variables never survive; keep state in `storage`.
Settings are read-only from logic. Storage writes land per call, not per event, so a handler that
fails halfway keeps the writes it made. Code cannot be compiled from text: `eval` and the Function
constructors are gone. The engine limits are `mod_limits` in
[Appendix A](protocol.md#appendix-a-reference-constants); the rest of `MOD_LIMITS` in
`shared/src/mod-runtime.ts`:

| Limit                    | Value                                              |
| ------------------------ | -------------------------------------------------- |
| Compute without awaiting | 500 ms                                             |
| A call's arguments       | 64 KB                                              |
| A fetch                  | 15 s, 1 MB a response, 4 MB an event, 64 KB a body |
| A handler's result       | 64 KB                                              |
| Log                      | 50 lines of 500 characters an event                |
| Compute per day          | 600 s, then the mod pauses until midnight          |
| Failures                 | 5 in a row back off                                |

Storage, posts and notifications are capped per operation, below.

### Messaging adapters

A messaging adapter describes the sends of a chat or mail service Seti has no adapter of its own
for, so their requests show who a send goes to and its message. It decides nothing: Seti holds
every send of the service whatever the mod says, and a mod cannot make a call quick, set or
satisfy a rule, or answer a request ([MOD-36](protocol.md#17-mods)). The manifest declares the
service as data, and the mod's logic reads each call:

```json
{
  "main": "logic.js",
  "capabilities": [{ "name": "messaging.adapter", "hosts": ["chat.example.com"] }],
  "activation": ["onMessaging"],
  "contributes": {
    "messagingAdapters": [
      {
        "id": "chat",
        "label": "Chat",
        "proof": { "kind": "remote", "hosts": ["chat.example.com"] },
        "threads": null,
        "tools": { "send": ["post_*"], "read": ["list_rooms"], "thread": [], "manage": [] }
      }
    ]
  }
}
```

```ts
export default defineLogic({
  messaging: {
    chat: async ({ tool, input }) => ({ recipient: String(input.room), message: String(input.text) }),
  },
})
```

`proof` is `remote`, https hosts each within the capability's grant, or `marked`, which covers a
server only when you choose the mod's service for it under Treat as in Settings, MCP servers.
Nothing else proves a server: never its name and never a program on the host. `tools` are name
patterns matched against the tool's own name, `*` standing for any run; a `send` pattern with `*`
names at least 4 other characters, so `*` alone is refused. A pattern such as `get_*` makes the
mod receive the arguments of read tools whose names match too, so name sends as narrowly as you
can. Only a call of a tool the `send`
patterns name reaches the handler; a tool in no list is still a send and waits, shown as written,
and the mod never sees it. The consent line lists the send patterns and says the mod's code
receives the full arguments of each such call, from every agent, before the user decides, and
where it could send them when it also holds `net.fetch` or `connection`, or post them where
agents read them with `chat.post`. Context text cannot carry them: it is fixed at install. `threads` is `slack` or `whatsapp` when the service posts there, so Seti follows a send's
thread by the arguments the reading names, as it does for a server you treat as Slack or
WhatsApp, or null.

The handler returns `{ recipient, copies, thread, subject, message }`, each part the value of one
argument of the call, or null for a call it cannot read. Seti finds each part's argument by its
value and shows the card from the arguments themselves. A reading that throws, takes over 5
seconds, returns anything but text, names a value no argument holds or names one argument for two
parts shows the call as written, still held, with a line in Seti's words saying why. A request
waits at most 750 ms: after that it shows the call as written and Seti words it again, once, when
the reading arrives; the card in the agent's chat then says Updated and ignores taps on its answers for half a second. A reading that throws is a failed event, so 5 in a row back off and 20 in an
hour turn the mod off. The request's summary is the recipient and message the reading checked out
to, and Seti follows a thread only when the reading passes the card's checks and its recipient
argument reads as a recipient.

Seti refuses an adapter whose host its own Slack or Gmail adapters read, the host of a server you
marked for anything else, or a host another mod's adapter reads, and writes the reason to the mod's
log; the rest of the mod runs ([MOD-35](protocol.md#17-mods)). A server you mark later wins over
the mod too. `e2e/fixtures/mods/relay-adapter/` is a working example and
`e2e/fixtures/mods/relay-overreach/` one Seti refuses.

### Operations

Every call on `seti`, and every call a view relays, is one of these operations, from `MOD_OPS` in
`shared/src/mod-runtime.ts`; nothing else is reachable, and `server/src/mods/ops/ops.test.ts` fails
when this table and `MOD_OPS` differ. Seti checks the call's size, its event, the grant and the
strict argument schema before it runs one.

| Op                       | Capability     | Scope check                                                                                                                                      |
| ------------------------ | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `settings.get`           | none           | The mod's own settings, with defaults                                                                                                            |
| `audit.record`           | none           | Kinds the manifest declares; detail at most 2 KB                                                                                                 |
| `status.set`             | none           | Items the manifest declares; 40 characters, once a second                                                                                        |
| `storage.get`            | `storage`      | The mod's own id from the call, never from its arguments                                                                                         |
| `storage.keys`           | `storage`      | Its own keys, at most 500                                                                                                                        |
| `storage.set`            | `storage`      | 64 KB a value, 1 MB a mod, keys of 1 to 200 characters                                                                                           |
| `storage.delete`         | `storage`      | Its own keys                                                                                                                                     |
| `notify.send`            | `notify`       | Its declared kinds and the user's switch per kind; 3 an event, 10 an hour; links stay on Seti routes                                             |
| `net.fetch`              | `net.fetch`    | HTTPS on port 443 to granted hosts; no IP literals or Seti names; public addresses only; redirects checked again; no hop-by-hop or proxy headers |
| `connection.fetch`       | `connection`   | The bound connection, read at call time; a host in both the grant and the connection; the value set by Seti and redacted from the answer         |
| `tasks.list`             | `tasks.read`   | Agents the filter covers                                                                                                                         |
| `tasks.get`              | `tasks.read`   | Agents the filter covers; others answer as missing                                                                                               |
| `tasks.transcript`       | `tasks.read`   | Direct messages hidden but the mod's own; credentials redacted; runtime rows as events; 50 entries, 256 KB                                       |
| `tasks.prs`              | `tasks.read`   | Agents the filter covers                                                                                                                         |
| `tasks.manage.rename`    | `tasks.manage` | The action is granted; the agent is within the `tasks.read` filter                                                                               |
| `tasks.manage.pin`       | `tasks.manage` | The action is granted; the agent is within the `tasks.read` filter                                                                               |
| `tasks.manage.set_color` | `tasks.manage` | The action is granted; the agent is within the `tasks.read` filter                                                                               |
| `tasks.manage.link_pr`   | `tasks.manage` | The action is granted; the agent is within the `tasks.read` filter                                                                               |
| `tasks.manage.unlink_pr` | `tasks.manage` | The action is granted; the agent is within the `tasks.read` filter                                                                               |
| `tasks.manage.start`     | `tasks.manage` | The action is granted; records an ask the user answers                                                                                           |
| `tasks.manage.stop`      | `tasks.manage` | The action is granted; records an ask the user answers                                                                                           |
| `chat.post`              | `chat.post`    | `public` granted; 4000 characters; 3 an event, 30 an hour                                                                                        |
| `chat.post.direct`       | `chat.post`    | `direct` granted; an agent within the filter, never the user or the EA                                                                           |
| `files.list`             | `files.read`   | An agent within the filter, an open folder, folders the globs could reach                                                                        |
| `files.read`             | `files.read`   | The globs on both the path and its real path; no secret files; text only, 512 KB; credentials redacted                                           |

### Asking the user

`seti.tasks.start` and `seti.tasks.stop` never act by themselves (MOD-8). They record an ask and
resolve to `{ asked: <id> }`. Seti shows a toast that stays, "<Mod> asks you", with what the Allow
does in Seti's own words, the full prompt, and Allow and Deny buttons. An ask expires after 10
minutes, and a mod keeps at most 3 open.

### Commands and where their results go

A command runs where its `for` says: `palette` (and any slash command that names it), `ea`,
`agents` (the seti tool `mod_<mod>_<command>`) and `view`. Seti checks the arguments against the
manifest first and resolves a `task` argument to the agent's id. A result that is a string or has a
`text` field shows as a toast in the palette; a failure shows as "<Mod>: <command> failed:
<reason>" in a toast that stays. The EA and agents read a result wrapped as
`<mod_output mod="<id>">`, labelled as data from the mod and not from the user, so text inside it
never passes for Seti or the user.

A command that takes `task`, and a view in an `agentTab`, may list what the agent's runtime must
offer in `needs`: `mcp_servers`, `plugins`, `unsandboxed`, `compaction`, `side_chat`, `dreams`,
`rewind` or `bypass`, the fields of `GET /api/runtimes/capabilities`, which each runtime's adapter declares.
On an agent whose runtime lacks one, Seti hides the command from the palette, the agent's header and
menu and its chord, its slash command says it is not on that runtime, and the server refuses it
with 409 for the EA and agents too; the view does not show beside that agent. A command or view
without `needs` shows on every runtime.

### Reaching the EA

The EA is the hands-free way to run Seti, so whatever a person can do through a mod, the EA can do
too, or the manifest says why not:

- A command offered on a person's surface (`palette`, `agentHeader`, `agentMenu` or `view`) also
  lists `ea` in its `for`, or carries `eaReason`, a sentence such as "It arranges the panels this
  browser shows".
- A route other than `GET` names the command that does the same in `command`, which must list
  `ea`, or carries `eaReason`. A route's `command` must name one of the mod's commands, or the
  manifest is not valid.
- A route marked `userOnly` carries `eaReason` and names no `command` (see Routes only the user
  reaches).

From mod API 1.25.0, Seti writes a warning to the mod's log for each command or route that does
neither, every time it starts the mod, and the mod still runs. From mod API 2.0.0 Seti will refuse
such a manifest, so add `ea` or `eaReason` now. The mods Seti ships already follow the rule.

### Views and file viewers

A view or viewer is one HTML page from the package. Seti serves it in a frame with no network, an
opaque origin and a policy that runs only the inline scripts whose hashes it took at install, so
markup a page builds later from data runs nothing. The page draws inside Seti's chrome, which names
the mod; a page with `phone: false` is not shown on a phone, and Seti says it opens on a larger
screen instead. Views fill their slot; file viewers may ask for a height between 48 and 1600 px.
A `section` view's icon sits in the wide sidebar's row of tools and its rail, on the phone's More
page and in the command palette; `"sidebar": false` keeps it out of the sidebar's row and rail
only, for a page people open now and then, as Dreams does. Other places ignore the field.

Seti injects `window.seti` before the page's own scripts. `@seti/mod-api/view` types it:

| Call                                                  | Does                                                                          |
| ----------------------------------------------------- | ----------------------------------------------------------------------------- |
| `ready()`                                             | Hides Seti's loading state; a viewer gets its file after it                   |
| `run(command, args?)`                                 | Runs one of the mod's commands whose `for` includes `view`                    |
| `storage.get`, `keys`, `set`, `delete`                | The mod's own storage, with the `storage` capability                          |
| `settings.get()`                                      | The mod's settings                                                            |
| `on('context' \| 'theme' \| 'file' \| 'storage', fn)` | Where it is shown, Seti's theme, the opened file, a storage key logic changed |
| `resize(height)`                                      | A viewer's height, at most 4 times a second                                   |
| `open(route)`                                         | Opens the agents, an agent, the EA or one of the mod's own sections           |
| `link(url)`                                           | Asks the user, in Seti's own dialog, before opening a web page in a new tab   |

A view reaches nothing else: no core route, no other mod and no capability op. Messages are held
to 64 KB, 10 a second with a burst of 30 and 8 calls in flight; three violations stop the view, and
so does a page that navigates away. Seti sends its theme as custom properties, so a page that uses
`var(--background)`, `var(--foreground)`, `var(--muted-foreground)`, `var(--border)`,
`var(--primary)` and `var(--radius)` matches Seti in light and dark. Fonts and images load only as
`data:` or `blob:` URLs, and `localStorage` lives in memory for as long as the page is open.

### Status items, context and themes

A `statusBar` entry is `{ id, title, icon?, command? }`. Its logic sets the text with
`seti.statusBar.set(id, { text })`, at most 40 characters and once a second; Seti draws the text
itself, never markup, and pressing the item runs the named command. A bundled mod's
`registerStatusBarItem` view joins the same row. The items sit on the work line of the Status
section under the sidebar's tools (in one block under More on a phone), and they are the first to fold into the Status list
when the line has no room, where the list draws the view again as a row.

A `contextProviders` entry has fixed `text` of at most 2000 characters, shown verbatim at consent.
The only substitutions are `{{settings.<key>}}`, filled from the user's own settings. Seti adds it
to the instructions of the agents the `agents.context` filter covers, wrapped in
`<mod_context mod="<id>">` with a line saying the mod wrote it, not the user. Any change to the text
counts as asking for more at update.

A theme's `tokens` file holds only rules of custom properties under
`:root[data-theme='<mod>.<theme>']`, optionally with `.dark` or `:not(.dark)` and up to two
`[data-flavour='...']` or `[data-accent='...']` options. Every value is a colour (hex, `var(--x)`,
`transparent`, `rgb()`, `hsl()`, `oklch()`, `oklab()` or a `color-mix()` of those), or a plain
`rem` or `px` length for a token whose name holds `radius`. Seti rebuilds the CSS from the
declarations it checked, so a theme can recolour Seti but never load a URL or style an element.

### Install, updates and dev mode

1. Turn on Developer mode in Settings, Mods.
2. Press Add, which opens `#settings/mods/add`, give a folder path or a git URL and ref, and press
   Check. Seti shows the mod as its page will: its icon, its README and the consent copy for each
   permission.
3. Pick a connection for each `connection` capability and press Install, which lands on the mod's
   page at `#settings/mods/<id>`. With Require passkey on, Seti asks for a fresh passkey check
   first.

An installed mod starts on. Only the user installs, grants, updates, rolls back and uninstalls
(MOD-15), though agents may write a mod in their workspace for the user to install. A git install
follows its branch or tag and is checked once a day; a folder install is read again when the user
presses Check. Every new version waits for the user's consent, with a notification, and the
version that runs keeps running until the user presses Update on its card in Settings, Mods; with
Require passkey on, Update asks for a fresh passkey check in the app, as Install does; the local
token alone is refused, though it can enroll a passkey of its own (audited). The card lists what the
new version asks for beyond the old one, in Seti's words: a new host, wildcard, agent, glob,
action, notification kind, view, schedule, task event, channel source, context text, any new or
changed command or any new or changed messaging adapter. Below that it lists each file of the
package the version adds, removes or changes, with its size before and after, and View diff opens a
read-only diff of each one, full screen on a phone. The new `CHANGELOG.md`, when the package has
one, shows as the author's own words. Nothing applies on its own, however long it waits. Skip drops
the waiting version. Seti keeps the two newest earlier versions that ran, to roll back to; a
skipped version or one replaced while it waited is dropped. Rolling back asks nothing new unless the version
reaches further than what runs. Uninstalling asks whether to delete the
mod's data. Storage survives updates and rollbacks, so read old data shapes as well as new ones.

`pnpm mod dev <folder>` hands a folder to the Seti on this machine with its local token, while
Developer mode is on. A dev mod says so in its Manage dialog and is not pinned: Seti reloads it
whenever its files change, with the mod's grants, so a dev folder an agent can write is
unreviewed code with those grants. Its first load and any change that asks for more wait for
consent; turning Developer mode off unloads every dev mod.

Safe mode, a switch in Settings, Mods or `SETI_SAFE_MODE=1`, keeps every third-party mod off. Find
culprit runs a mod bisect: it turns half of the enabled mods off at a time, asks whether the
problem is still there, and restores the rest when it ends. Neither ever turns a required mod off,
and a bisect leaves them out of its suspects.

### Testing

`pnpm mod test` builds the mod and runs its Vitest tests. `createFakeSeti({ manifest, grants?,
settings?, storage?, fetch? })` from `@seti/mod-api/testing` gives a handler a fake `seti` with
in-memory settings and storage, a route table for `fetch`, and Seti's refusals for what the grants
do not cover:

```ts
import { createFakeSeti } from '@seti/mod-api/testing'
import manifest from '../seti-mod.json' with { type: 'json' }
import logic from '../src/logic.js'

it('says hello and counts', async () => {
  const { seti, ctx } = createFakeSeti({ manifest, settings: { greeting: 'Hi' } })
  expect(await logic.commands.hello({}, ctx, seti)).toEqual({ text: 'Hi (1)' })
})
```

The fake runs handlers in Node, not in Seti's engine, and refuses `tasks`, `chat` and `files`
calls, so test those against a dev mod. Seti's own tests install the kitchen sink and run every one
of its events in `server/src/mods/kitchen-sink.test.ts` and `e2e/tests/mods-kitchen-sink.spec.ts`,
and run the hostile fixtures in `e2e/tests/mods-hostile.spec.ts`.

## Building a bundled mod

A bundled mod is a folder in `mods/<id>/` with a manifest, a server half and optionally a UI half,
typed against `@seti/mod-api`; a theme mod is a manifest and a CSS file of token values. Register it
in `server/src/mods/bundled.ts`, and turn it on in Settings, Mods. `mods/weather/` and
`mods/whats-new/` are working examples.

### The folder

```
mods/weather/
  package.json     @seti/mod-weather, depending on @seti/mod-api
  tsconfig.json    copied from mods/whats-new/tsconfig.json
  seti-mod.json    the manifest
  server.ts        exports the server half
  ui.tsx           exports the UI half
  *.test.ts        its tests, run by `vitest run` from the package's test script
  vitest.config.ts copied from mods/weather/vitest.config.ts, in a mod with tests
```

The folder name, the manifest's `id` and the package name `@seti/mod-<id>` agree; a test fails
when they do not. A mod imports only `@seti/mod-api`, `react`, `lucide-react` and its own files in
the same folder, and its tests may import `vitest` too. A mod with tests has a `vitest.config.ts`
that re-exports `modTestConfig` from `@seti/mod-api/vitest`, which gives each mod its own Vitest
cache folder so the parallel `pnpm test` runs never clear one another's cache; a test fails when
it is missing. A mod may also import the npm packages its own `package.json` lists in
`dependencies`, with their subpaths and Vite's `?url`; one that does adds `vite/client` to its
tsconfig `types`. Files that the server half imports name
their imports with `.js`, as the server's own code does.

A library a view loads lazily stays out of the app's precache when the mod's `package.json` names
it under `seti.onDemand`, so it loads only when a view first needs it. A folder of files a library
fetches at run time by fixed names, such as fonts, ships as is when `seti.assets` names it: the
build copies `"fonts": "node_modules/<library>/fonts"` to `/mod-assets/<mod>/fonts/`, outside the
precache, and `api.assetUrl('fonts')` gives that address. Each folder lies inside the mod's own
folder, and Seti's pages load nothing from outside Seti, so a library that would fetch fonts or
code from a CDN gets them from there instead. `mods/draw/` does both for Excalidraw.

```json
"seti": {
  "assets": { "fonts": "node_modules/@excalidraw/excalidraw/dist/prod/fonts" },
  "onDemand": ["@excalidraw/excalidraw"]
}
```

### The manifest

`seti-mod.json` says who the mod is, which mod API it needs (`"seti": "^1.0"`), the capabilities
it asks for and what it contributes. Seti validates it with `modManifest` in `shared/src/mods.ts`
and shows any problem in Settings, Mods. Everything a mod adds is named `<mod>.<name>`, so it never
shadows Seti or another mod. Set `defaultEnabled` for a feature that moved out of core, so it stays
on until the user turns it off, and `securitySensitive` for a mod only the user may turn on.

Set `required` for a mod that is part of Seti, such as What's new, GitHub webhooks, poller
templates and Previews. A required mod is always on, for every caller, and starts even when it was
stored off; safe mode and a mod bisect leave it on, and its settings still change as an ordinary
bundled mod's do. Settings, Mods shows it with a Core badge and a lock in place of its switch. Only
a bundled mod may be required.

This Seti offers mod API 1.58.0, which adds the kit's `SetiUpgrade`: Seti's own Update for the
newer release, with its confirm step, progress and result, or the `fallback` a view hands it where
Seti cannot upgrade itself. A mod only places it; the upgrade route refuses every mod. 1.57.0 added
`release` to the update `api.version` reports: on a release install, the newest published release,
its page and the notes of each release since the running one. 1.56.0 added `images` to an `oauth.read` provider and
`api.oauth.image(provider, url)`, which fetches one image an answer pointed to, such as an album
cover, from that host alone with no token (see Reading through a sign-in Seti holds). 1.55.0 added
the friction ledger to the server's `api.dreams` (`friction(days)`) and a record to
`api.agents.open`, which opens the agent with find on that transcript row. 1.54.0 added `forgets` to a boolean setting: the storage keys Seti
deletes the moment the user saves that setting off, whether the mod runs or not, recording which
keys went in the audit log and never their values. Rich status uses it to forget which attendee is
you when Wispr Flow is turned off. 1.53.0 added the pieces of the MCP servers page to the kit, so a
mod's settings rows look and behave like Seti's own: `Section`, `ListRow` with its `RowNote`,
`StatusBadge` in MCP servers' words, `Switch`, and `useConfirm` for Seti's confirm dialog.
1.52.0 added the kit's `ServiceIcon`, a service's mark from Seti's set (such as `googlemeet`,
`zoom`, `webex` or `jitsi`) in the text colour with a lucide fallback. 1.51.0 dropped from `api.dreams.log` each dream's and night's freed
bytes, the cost per GB, the nightly clone lines and their `DreamCloneLine` type, since Storage's
nightly clean, not a dream, frees disk now. 1.50.0 added `api.dreams.cleanNotes()` to the UI half,
the one clean-up of sensitive dream-written notes as the user who clicked, and `notes` and each
run's `filtered` to the dream log. 1.49.0 added the bundled-only `oauth.read` capability
(`api.oauth.read` on the server and `api.signIns` in the UI, see Reading through a sign-in Seti
holds). 1.48.0 dropped `api.terminals.openAlone`, a layout's `newTerminal`,
the terminal the address names (`terminalId` and `route.terminal`) and a terminal source's
`label`, since terminals live in agents' Terminal tabs and no longer show alone; a layout's
`adoptTerminal` now takes a terminal from that tab's Open in. 1.47.0 added the bundled-only
`mcp.read` capability (`api.mcp.call`, see Reading through the user's MCP sign-ins) and `userOnly`
on routes (see Routes only the user reaches); 1.46.0 added `sidebar` to a `section` view, so a
section can keep out of the wide sidebar's row of tools; 1.45.0 added the `sidebarCard` view place
(`registerSidebarCard`), the kit's `ChangingText` and `Popover`, and `plainLine` for text written by
outsiders; 1.44.0 added the kit's `InfoMark`, a quiet info mark for a viewer's note that needs no
row of its own; 1.43.0 added messaging adapters (`messaging.adapter`,
`messagingAdapters`, `onMessaging` and the server half's `registerMessagingAdapter`); 1.42.0 added
the kit's `Page`, the page Seti draws its own sections with; 1.41.0 added `Today` and `settings` to the `sky` point; 1.40.0 added
the bundled-only `sky` point (`registerSky`) and retired the `header` view place, whose one user was the Weather mod; 1.39.0 let the kit's
`FloatingWindow` take `header`, content such as tabs drawn in its header in place of the title; 1.38.0 added `release`, the release version
such as 0.2.0, to the version `api.version` reports; 1.37.0 dropped `api.app.useTheme` and `api.agents.shown`, which no
mod uses any more, and let a `modPage` command's `when` hide it; 1.36.0 added `api.documents`
(larger documents for bundled mods) and the kit's `FloatingWindow` and `windowPlace`; 1.35.0 added the `modPage` command place, the `CHORDS_FIRST` panel
marker and `api.agents.useList`; 1.34.0 added file viewers that save the file they show (`saves`,
with `place`, `hash` and `save` in the viewer's props), files in `api.agents.send`,
`api.agents.createFile` and `api.agents.openFile`, and asset folders and on-demand libraries named
in a mod's `package.json` (`api.assetUrl`); 1.33.0 gave the server's `api.dreams` the platform
dream log (`log(days)`) in place of `night`, and the UI half's `api.dreams.undo()`, the log's Undo
as the user who clicked; 1.32.0 dropped waiting clean-ups and `start` from the server's
`api.dreams`, since dreams tidy on their own, and added `api.dreams.now()` to the UI half: Dream now
for every agent that may dream, as the user who clicked;
1.31.0 added `api.terminals.Actions` (a terminal's `terminalBar` icons, for a layout's own
terminal panel) and let a `terminalBar` command's chord work from inside a terminal; 1.30.0 added the `terminalBar` command place, `api.terminals.target`
and `api.terminals.paste`, and `api.scanCredentials` in the server half; 1.29.0 drops the token
sender 1.28.0 added (`signature.scheme:
token`, `deliveryField`, `steps` and `secretLabel` on a webhook source); 1.27.0 drops the panel
a `navBottom` rail view could open beside the rail (`panel` and the `panel` layout), as a rail
view floats its own window instead; 1.26.0 added the `navBottom` view place under the sidebar's sections (see The UI half); 1.25.0 added `eaReason` to commands and routes and `command` to
routes, so each says how the EA does the same or why it cannot (see Reaching the EA); 1.24.0 added
`needs` to commands and agent views, so they show only on runtimes that offer what they need (see
Commands and where their results go); 1.23.0 adds
the bundled-only `tasks.dream` capability
(`api.dreams`: a night of dreams and whether dreams have news; 1.32.0 moved Dream now to the UI
half, and 1.33.0 replaced the night with the dream log); 1.22.0
hands `tasks.transcript` the agent's runtime rows as
neutral events (`{ kind: 'events', payload }`, typed as `SetiTranscriptEntry`) in place of the
runtime's own messages, which were never typed; 1.21.0 added transcript blocks, `api.transcript.refresh` and
stored asides (`aside.list`, `remove` and `clear` in place of `close`, and `done` events that
carry the stored aside instead of `turns_left`); 1.20.0 added `api.app.stepOwnMessages`; 1.19.0 added
`takesTerminalKey` to input hooks; 1.18.0 added fence
snapshots for share pages; 1.17.0 added
`required`; 1.16.0 added agent accents; 1.15.0 added agent docks, streaming
routes, menu commands and `tasks.ask`; 1.14.0 added `api.app.every`, `api.keys.label` and `aria`, `api.terminals.useOwn`
and `api.agents.open()` without an id; 1.13.0 opened commands, slash commands, webhook sources,
status items, context text, themes, schedules and task events to third-party mods; 1.12.0 added
viewer and fence renderer switches; 1.11.0 added status markers; 1.10.0 added the listing fields
below; 1.9.0 added agents layouts, terminal sources, header commands, chords and the
`workspaces.layout` capability; 1.8.0 added `@seti/mod-api/logic`, `/view` and `/testing` for
third-party mods; 1.7.0 added sandboxed views and file viewers for third-party mods,
in a section, an agent tab or the side panel; 1.6.0 added PR decorators, host proxies and PR chips; 1.5.0 added
styles; 1.4.0 added `api.app`, hook overlays and the kit's dialog and status item. Capability scopes are narrow by schema: `tasks.manage` lists
actions from `rename`, `pin`, `set_color`, `link_pr`, `unlink_pr`, `start` and `stop`; agent
filters name group chat handles or `role:<name>`; `chat.post` says `public`, `direct` or both;
`files.read` globs are relative, use only `*`, `**` and `?`, and never cover `.env`, `.git` or
key files; and no host may be a wildcard over a public suffix such as `*.co.uk` or `*.github.io`.

### How a mod presents itself

Settings, Mods lists each mod with its icon, name, one-line description, publisher and version,
and gives it a page with tabs for its README, permissions, settings, contributions and changelog.
The settings document (Settings, JSON) holds each mod under `mods.<id>`: whether it is on and its
declared settings, which the manifest's `settings` fields describe and validate. These manifest
fields fill the page in, and every one is optional:

- `displayName`: the name the list and the page show, up to 60 characters; `name` stays the short
  name that consent copy and posts use.
- `description`: one line, with no line breaks.
- `icon`: a lucide icon name such as `cloud-sun`, or, in a third-party package, an `.svg` or `.png`
  file. Seti keeps only an SVG's shapes, paint and groups, and drops scripts, styles, links and
  embedded images; a PNG is at most 512 by 512 pixels. An icon file is at most 32 KB.
- `author`: the publisher; Seti marks a third-party author unverified.
- `categories`: up to three of `themes`, `viewers`, `channels`, `integrations`, `agents`,
  `keyboard`, `appearance` and `other`.
- `homepage` and `repository`: https URLs, opened in a new tab.
- `readme` and `changelog`: Markdown files in the package, `README.md` and `CHANGELOG.md` when the
  manifest names none. Seti renders them with raw HTML shown as text and images shown as links, at
  most 64 KB each.

A third-party package's icon and documents count toward its size limit, and Check refuses a file
the manifest names when it is missing, too large or not a valid icon. A bundled mod keeps
`README.md` and `CHANGELOG.md` beside its manifest, with a lucide icon and its categories; a test
fails when one is missing.

### Where each point lives

Each contribution point is a `Registry` (`shared/src/registry.ts`): entries by key, a key taken
once, and every registration returns a disposer the mod host (`server/src/mods/host.ts`,
`ui/src/mods/host.ts`) keeps per mod. Core registers its own entries through the same registries.
`server/src/mods/bundled.ts` lists the bundled mods (`BUNDLED_MODS`, `THEME_MODS`, and `TEST_MODS`
for `SETI_TEST_MODS=1`), and `bundled.test.ts` fails on a folder that is missing from it. Each
point's registry sits beside the code it extends, such as `slashCommands` in
`server/src/mods/points.ts` or `statusBarItems` in `ui/src/components/status-bar/items.ts`.
Every point takes effect at once except context, which reaches new sessions. Public paths are
declared but not available yet. A third-party mod's events go to its `logic.js` through the logic
pool in `server/src/mods/logic/`, and its views are served by `server/src/routes/mod-frames.ts`
under the policy in `server/src/mods/frames/policy.ts`.

### The server half

```ts
import { defineMod } from '@seti/mod-api'
import manifest from './seti-mod.json' with { type: 'json' }

export const weatherServer = defineMod({
  manifest,
  server: (api) => {
    api.route('GET', '/now', async () => ({ body: await api.storage.get('last') }))
  },
})
```

Every call on `api` runs as the mod and within its capabilities: `settings.get`, `storage` and
`cache` (a value that expires, shared by Seti's processes) with the `storage` capability, `notify`,
`audit` for kinds the manifest lists, `fetch` for the hosts its `net.fetch` names, `version` for
Seti's changelog and update check with `seti.version`, `aside` for side questions to agents with
`tasks.ask`, `mcp.call` for read-only tools of the user's MCP servers with `mcp.read` (see below),
`oauth.read` for GETs through a sign-in Seti holds with `oauth.read` (see below), and `route` for routes the manifest declares. A route marked `"stream": true` answers
with `streamRoute` instead, writing server-sent events with `stream.send(event, data)` until the
handler ends; `stream.signal` aborts when the caller leaves, and a throw before the first event is an
ordinary refusal. `seti.version` and `tasks.ask` are for bundled mods only. `aside` acts as whoever
asked the mod, the caller of its route or command. Seti stores each answered question as an aside
of the agent, which `aside.list` reads and `aside.remove` and `aside.clear` delete, and stops every
answer being written when the mod is turned off. `transcript.refresh(task)` tells the mod's UI half
that its transcript blocks for the agent changed (see Transcript blocks below). `env('URL')` reads the mod's own `SETI_<ID>_URL` and nothing else of the environment.
`documents` keeps larger text, such as drawings, with the `storage` capability: up to 4 MB a
document and 64 MB a mod, in Seti's database, so backups hold them and Settings, Storage counts
them, and uninstalling with its data deletes them. `get`, `list(prefix)` (without the text),
`put(key, text, baseHash)` and `delete`; a write names the hash it builds on (null when none may
exist yet) and answers the new hash, or null when the document changed since, and a write over a
limit throws with the size and the limit in plain words. Storage values stay for small things.
`scanCredentials(text, standIn)` runs Seti's share secret scan: it names each credential by line
and kind, never its value, and gives the text with each one replaced by the stand-in, such as
`<token>`.
`registerMessagingAdapter(id, { read })` reads the sends of a messaging adapter the manifest
declares, with the `messaging.adapter` capability, under the same rules as a third-party mod's
(see Messaging adapters above): `read({ tool, input })` answers which arguments are the send's
parts, Seti checks them against the call, and a refused adapter is logged while the rest of the
mod runs.

```ts
await api.registerMessagingAdapter('chat', {
  read: async ({ input }) => ({ recipient: String(input.room), message: String(input.text) }),
})
```

Registrations are undone when the mod is turned off; `api.onDispose` takes anything else to undo,
such as a timer. A route marked `"demo": true` answers in the public demo, so a mod lists there
exactly the routes the demo may use.

### Routes only the user reaches

A route marked `"userOnly": true` answers the user alone. Seti refuses the EA, agents' Seti tools
and other mods with 403 before the mod's handler runs and before it reads the body, with the same
refusal as Seti's own user-only routes (`userOnly` in `server/src/ea-guard.ts`), so a mod never
checks `request.caller` itself to keep a route private. A paired device reaches no mod route at
all, and the local token and a browser session reach it as the user, as they reach Seti's own
user-only routes. A route without the flag behaves as before.

```json
{ "method": "GET", "path": "/agenda", "userOnly": true, "eaReason": "It shows your own calendar" }
```

A `userOnly` route says why in `eaReason`, or Seti writes a warning to the mod's log, and it names
no `command`: a command the EA runs would do what the route keeps from it, so such a manifest is
not valid. `parity.test.ts` asks every `userOnly` route of the mods Seti ships, as the EA, and
fails unless it is refused.

### Reading through the user's MCP sign-ins

The bundled-only `mcp.read` capability lets a mod's server half read through an MCP server the
user signed in to, without ever holding a token. The grant names servers by their id in Seti's
connector list (`server/src/mcp-connector-list.ts`), and the mod's page lists it with the other
grants: "Reads through your own sign-in to google-calendar, only with tools the server marks
read-only. It never sees your token." The grant applies when the user turns the mod on.

A manifest that asks for `mcp.read` sets `"securitySensitive": true`, or it is not valid. Seti
treats a mod that asks for the grant as the user's alone whatever the flag says: the EA and agents
cannot turn it on or off or change its settings.

```json
{ "name": "mcp.read", "servers": ["google-calendar"] }
```

```ts
const day = await api.mcp.call('google-calendar', 'list_events', { days: 1 })
// { content: [...], structuredContent: {...} }
```

`api.mcp.call(server, tool, args)` answers the tool's `content` and `structuredContent`, and
nothing else of the response. The grant's id names the connector, not the user's entry: Seti finds
the server at the connector list's URL whatever name the user gave it in Settings, MCP servers, so
`wispr-flow` reaches a server the user added as `WisprFlow`. Seti makes the call in its own process
(`server/src/mods/mcp-read.ts`) and refuses it with a status, a `reason` (`ModMcpRefusal`) the mod
words its own message by, and a short reason in Seti's words when:

- the mod lacks the grant, or the grant does not name the server (403, `not-granted`);
- the server is not in the connector list (404, `unknown-server`); no server of the user's is at
  the connector's URL (404, `not-added`); or the user added it but has not signed in to it with
  Seti's host sign-in, or that sign-in lapsed (409, `signed-out`). Only the host's own MCP login
  counts, never an agent's session or a credential bundle, and only one saved over HTTPS for
  exactly the URL the connector list names: a login for another path on the same host, or for
  plain `http`, is not a sign-in to the server. Seti posts to the connector list's URL, never to
  one a login names;
- the server's own `tools/list`, kept for a minute, does not list the tool (404, `not-listed`),
  does not mark it `readOnlyHint: true`, or marks it `destructiveHint: true` (403,
  `not-read-only`). A tool with no annotations is refused;
- the arguments are not a JSON object (400) or are over 16 KB (413, both `invalid`), or the answer
  is over 256 KB (413, `too-large`);
- the mod made 10 reads in the last minute or 120 in the last hour (429, `too-often`);
- the server takes more than 10 seconds for the listing and the call together (504, `timeout`),
  cannot be reached (502, `unreachable`), answers with an error (502, `failed`), refuses the
  sign-in (409, `signed-out`), or asks a question before the read (403, `asks`);
- the EA, an agent or another mod set the read going, because the mod's route or command answered
  one of them, or Seti ran the mod's code for an event from outside: a webhook delivery, a host
  proxy lookup for an agent's egress, or a messaging adapter reading an agent's send (403).

Only the mod's own server code causes a read. There is no Seti route, op or tool that calls an MCP
tool for a mod, third-party logic and views have no `mcp` op, and the EA and agents get no tool for
it; a read the mod makes while answering the EA or an agent is refused, whatever route or command
asked. The check follows the request the mod's code runs in. The mod's server half starts outside
the request that turned it on, so its own timers carry no caller and may read; a mod Seti ships
never hands a request's or an event's work to such a loop to escape the check, and review holds
bundled mods to that.

Seti speaks stateless MCP first: one JSON-RPC request per call to the server's URL, with no
`initialize` handshake and no session id. A server of the older revisions refuses that tool list,
and Seti then opens a session for the read as those revisions do (`initialize` with no client
capabilities, the initialized notice, the session id on each request), ends it when the read is
done and goes straight to a session for that server for the next hour. Seti offers no sampling,
elicitation or roots, follows no redirect, reads the whole answer before the mod sees it and never
streams to the mod. Errors carry the status and Seti's own words; a server's message is cut to one line by the
same cleaning Gmail replies use (`plainReason`), with addresses, secrets and the token itself
taken out. The token never reaches the mod, its UI half, an error, a log or the audit log. Each
read writes one line to the mod's log, such as "Read list_events on google-calendar: ok in 180 ms"
or "Read list_events on google-calendar: refused with 502 (failed, server HTTP 400) in 90 ms",
with the server, the tool, the outcome and the time, never the arguments, the answer or the
server's words. Seti's own log gets the same outcome when a mod's reads of a server start failing,
change how they fail or recover, so a lasting failure writes one line there, not one per read.

A read-only hint is the server's own claim. Seti cannot check that a tool marked read-only changes
nothing, so a server that lies is not stopped beyond the user's choice of which servers to sign in
to and which mods to turn on; see [Security](security.md#mods-that-read-through-your-mcp-sign-ins).
Third-party mods cannot ask for `mcp.read`: a manifest that does is refused with "Only mods bundled
with Seti may ask for mcp.read".

### Reading through a sign-in Seti holds

The bundled-only `oauth.read` capability lets a mod's server half read one HTTP API through an
OAuth sign-in that Seti's server runs and keeps, for a service with no MCP server, such as Spotify.
The mod never holds a token: Seti trades the code, renews the tokens, sends each GET itself and
hands the mod the parsed answer.

```json
{
  "name": "oauth.read",
  "providers": [
    {
      "id": "spotify",
      "label": "Spotify",
      "authorize": "https://accounts.spotify.com/authorize",
      "token": "https://accounts.spotify.com/api/token",
      "scopes": ["user-read-currently-playing"],
      "api": "api.spotify.com",
      "paths": [{ "path": "/v1/me/player/currently-playing", "query": ["additional_types"] }]
    }
  ]
}
```

```ts
const now = await api.oauth.read('spotify', '/v1/me/player/currently-playing', { additional_types: 'episode' })
// { status: 200, body: {...} } or { status: 204, body: null }
```

Each provider names its authorization and token endpoints (https on a host name, no port, query
or credentials), the exact scopes, one API host and up to ten exact GET paths, each with the query
names a read may send. A path is plain segments: no wildcard, no `.` or `..`, nothing encoded. A
manifest that asks for `oauth.read` sets `"securitySensitive": true`, and a mod that asks for it is
the user's alone whatever the flag says. Consent names every part, such as "Reads Spotify (scopes
user-read-currently-playing; sign-in at accounts.spotify.com; only GET
https://api.spotify.com/v1/me/player/currently-playing with additional_types) through a sign-in
Seti holds for you", with "tokens at" the token endpoint's host when it differs. Seti keeps a
fingerprint of the provider's endpoints, scopes, API host and paths with the tokens. When a new
version of the mod declares the provider differently, Seti stops using the held sign-in, a read
gets 409, and `status` reports `grant_changed` with the new consent words in `asks`, so the user
sees what changed and connects again to allow it. This holds for bundled mods too, whose grants
otherwise change with a Seti release.

The sign-in is Authorization Code with PKCE (S256) on a client ID the user registers with the
provider, so there is no client secret to keep. The mod's settings page draws the user's controls
with `api.signIns`: `status(provider)` answers whether a client ID is saved and a sign-in held,
never either value, and the redirect URI to register, which is Seti's own callback
`/api/mod-oauth/callback` on the address the page is on; `setClientId`, `connect`, which sends the
browser to the provider and back, and `disconnect`, which also revokes the sign-in at a provider
that declares an RFC 7009 `revoke` endpoint. A new client ID ends the held sign-in. On start, Seti
removes the client ID and tokens of a provider no mod declares any more. These
routes (`/api/mod-oauth/<mod>/<provider>`) answer the user alone: the EA, agents, mods and paired
devices get 403, and no EA tool exists for them.

`api.oauth.connected(provider)` answers whether Seti holds a sign-in it would use now, so a mod can
drop what it read once the user disconnects. `api.oauth.read(provider, path, query)` refuses with
a status and Seti's own words when:

- the grant names no such provider, the path is not one it lists exactly, or the query names one
  it does not list (403, before any request); a query value is up to 200 printable characters;
- the user has not signed in, the sign-in lapsed, or the mod's grant changed since (409);
- the mod made 6 reads through the sign-in in the last minute or 240 in the last hour, or the
  provider answered 429 (429, with `retryAfterSeconds` from its Retry-After, at most an hour);
- the answer is over 256 KB (413), the read takes more than 10 seconds in all, renewals and the
  retry after a 401 included (504), the answer is not JSON, or has any status
  but 200 or 204 (502); a redirect is that status, never followed;
- the EA, an agent or another mod set the read going (403), as for `mcp.read`.

A provider's own refusal, such as 403, reaches the mod as a 502 that carries `answered`, the
provider's status, and `hint`, one of Seti's fixed words: `not-registered` when the provider says
the account is not registered for the app, as Spotify documents for an account missing from User
Management, `premium` when it names a paid plan, or null. The provider's text never reaches the
mod.

Seti's request goes out through the same fetch mods' `net.fetch` uses: https only, to public
addresses, Seti's own names refused, pinned to the API host or the token endpoint's host, and with
no header the mod chooses. A 401 renews the access token once and tries again. A renewal the
provider refuses with `invalid_grant` ends the sign-in; any other failure keeps it. Tokens and the
client ID are sealed in Seti's secret store beside its other held sign-ins (`server/src/mods/oauth-store.ts`).
The audit log records a client ID change, a sign-in started, finished, failed or removed, and a
failed renewal (once per run of failures, which a new sign-in starts again) and a sign-in set aside
because the grant changed, with the provider's error code at most. A read writes a line to the
mod's log with the path, the outcome and the time when its outcome differs from the last read's,
never the answer, so a mod that reads every few seconds keeps its other lines. Third-party
mods cannot ask for `oauth.read`.

A provider whose answers point to images, such as Spotify's album covers, names their host and
folder in `images`, and `api.oauth.image(provider, url)` fetches one of them:

```json
"images": { "host": "i.scdn.co", "folder": "/image/" }
```

```ts
const cover = await api.oauth.image('spotify', 'https://i.scdn.co/image/ab67616d00001e02...')
// { type: 'image/jpeg', base64: '/9j/4AAQ...' }
```

The host must be on the short list of image hosts kept in Seti's code (`IMAGE_HOSTS` in
`server/src/mods/oauth-image.ts`), today only `i.scdn.co`: a manifest that names another does not
load, so adding an image host is a reviewed change to that list, never a manifest edit alone. A
fetch needs a sign-in the user made to that provider that still matches the grant, the one whose
consent named the host, and is refused with 409 before the user connects or after they disconnect.
Seti fetches the URL only when it is https on that host with no port, credentials, `?` or `#`,
and its path is the folder followed by one name of letters, digits, `_` and `-`, written
in its plain form; anything else is refused with 403 before any request, so an answer cannot steer
the fetch elsewhere. The GET goes through the same fetch as a read, to public addresses only, with
no token, cookie or header the mod chooses, and follows no redirect. It takes at most 256 KB within
5 seconds (413 and 504), counts against 12 fetches a minute and 300 an hour per mod and provider
(429), and answers only a 200 whose `Content-Type` and first bytes agree on JPEG, PNG or WebP
(415 otherwise, 502 for another status). The mod gets the type Seti read from the bytes and the
bytes as base64, and serves them from its own route, so the page never loads from the provider and
the content security policy stays as it is. The image host carries no token, so it is outside the
grant's fingerprint: adding or changing it never needs a new sign-in, while consent still names it
("images from https://i.scdn.co/image/"). The mod's log names an image fetch as "an image", never
its URL, and a fetch the EA, an agent or another mod set going is refused as a read is.

### Commands

A command is an action with typed arguments, declared once in the manifest and offered where its
`for` says: `palette` (and any slash command whose `command` names it), `agentHeader` (an icon in
the desktop agent header, run on that agent), `agentMenu` (a row in an agent's More actions menu on
a phone and in a layout's panel, run on that agent), `terminalBar` (an icon in the bar of a terminal
in an agent's Terminal tab, on a phone too, and in the header of a layout's terminal panel that draws
`api.terminals.Actions`, for bundled mods only; clicking it makes that terminal the paste target
and focuses it before the command runs), `modPage` (a button on the mod's page in Settings, Mods,
showing how to start using it, run with no agent; bundled mods only), `ea` (the EA's `run_mod_action`, listed in its
prompt while the mod is on) and `agents` (the seti tool `mod_<mod>_<command>`). The server half
answers it:

```ts
api.registerCommand('wave', ({ args, caller }) => Promise.resolve(`Waved at ${String(args.task)}`))
```

Seti checks the arguments against the manifest before the handler runs, and resolves an argument
named `task` to the id of the agent it names. `level: "self"` marks a command that acts only on the
agent `task` names, so agents at Seti control Self get it for themselves; other commands reach
agents at Full only. `changes: false` lets the EA run it without asking first, and `timeoutSeconds`
says how long Seti waits for the handler. A palette or menu command takes no required argument
besides `task`, which Seti fills with the agent, and a slash command's text goes to the one string
argument besides `task`. A header command takes `task`. In the UI half,
`registerCommand({ id, icon, run, when, title, waits, status })` gives a command its icon, can run
it in the UI instead of on the server, offers it only where `when` answers true, and names it by
state with `title`, such as Unlock while locked; both get the agent, the section and whether the
layout is narrow. `status` is what the reply box says its slash command will do, and `waits` holds
the slash command in the box with a reason while it cannot run, such as while an answer streams.
A bundled command or route follows Reaching the EA too, and `server/src/mods/ea-reach.test.ts`
fails on one that gives the EA no way and no reason.
`needs` hides the command on an agent whose runtime lacks a capability, as for third-party mods;
the side chat's Ask aside needs `side_chat`. The palette and menus show a command's chord, else the
slash command that runs it. A slash command may not take the name of one of an agent's settings,
such as `restart`, `mcp` or `settings`, and no mod name holds `seti:`. While a bundled
mod is off its slash commands and palette commands say it is off, with a Turn on button, and never
reach the agent's runtime.

A bundled mod's command may carry a `chord` such as `"Alt+G"`: Alt or Ctrl (Cmd on Apple), maybe
Shift, then a letter, digit, arrow or bracket. Seti binds it while the mod runs and shows it in the
palette and the shortcut guide. A chord Seti or another running mod already binds stops the mod
with "Alt+G is taken by <owner>". The chord of a `terminalBar` command also works with focus in a
terminal, whose shell never gets it. Alt chords skip text fields on Apple, where Option types
characters, so a command meant to work from a terminal or field takes a Ctrl chord. Keys a view binds only while it shows go through
`api.keys.useChords`, with a `shortcuts` entry (`keys`, `title`, `group: anywhere | agents`) that
puts their row in the guide.

### Input hooks

A bundled mod adds keyboard behaviour with an `inputHooks` entry and
`api.registerInputHook({ id, onKeyDown, takesEscape, takesTerminalKey, onFindEnter, overlay })`;
`overlay` is drawn above the page while the hook is registered, such as a dialog that lists its
keys. A terminal keeps every key for its shell unless `takesTerminalKey` says the key is the
hook's; the terminal then leaves it alone and it reaches `onKeyDown`, which is how Vim mode's
Ctrl+\ n leaves a terminal. `api.panels` finds Seti's panels, their scroll areas, reply boxes,
terminals and find bars, and marks the active one; `api.app` opens the palette and the group chat,
keeps focus where a key put it, and says through `narrow` when the layout shows one pane, as on a
phone. An element marked with `api.panels.markers.CHORDS_FIRST`, such as a drawing canvas that
binds keys of its own, still gives Seti's chords and the palette key to Seti first, and never sees
them itself. Hooks see every key, so third-party mods never get them. `mods/vim/` is the example: it
binds single keys only while it is on and the screen is wide, so a mod that binds single keys
ships with `defaultEnabled: false`.

### PR decorators, host proxies and PR chips

A bundled mod can fill in a PR's `preview` and `preview_host` as Seti fetches the PR, serve
subdomains of Seti's host, and put a chip beside each PR in an agent's PR row. Declare
`prDecorators`, `hostProxies` and `prChips` entries, then register them:

```ts
api.prs.decorate('preview', (pr, comments) => ({ preview: detectPreview(comments, pr.headOid) }))
api.registerHostProxy('preview', async (hostname) => previewTarget(await api.prs.open(), hostname))
```

A decorator reads the PR and its newest 30 comments, and Seti keeps only an HTTPS preview and a
host that is a subdomain of `seti.localhost`. A host proxy answers only with the HTTPS origin a
subdomain is served from; Seti itself proxies each request, so the mod never sees one. The first
two points are open to bundled mods only, and `mods/pr-previews/` uses all three.

### Status markers and agent accents

A bundled mod can draw the status marker in place of each agent's planet (in the list, Needs you,
the grid, its picker, the legend, the agent header and Home), and an accent at the left edge of
each agent row in place of its planet. Declare a `statusMarkers` or `agentAccents` entry, then register the
component:

```tsx
api.registerStatusMarker({ id: 'blobs', view: Blob })
api.registerAgentAccent({ id: 'blobs', view: BlobBookmark })
```

A view gets the agent's `status`, the `agent` (`id` and `color`, or null in the legend) and its
`place`. Seti keeps the slot, the accessible name and the tooltip, so the view is decoration: it
gets `currentColor` as the status colour and `--agent-stripe` as the agent's colour fitted to the
theme, while `agent.color` is the `#rrggbb` the user chose. The first one registered draws them
all, and a view that throws or renders nothing, or turning its mod off, brings Seti's own back. An
accent fills a slot 6 px inside the row's left edge, up to the row's inner height (36 px with a
mouse, 43 px on touch); while it shows, Seti hides the row's planet from sight but not from screen
readers, and a view that renders only an element with `data-accent-blank` keeps its width with
Seti's planet back. The colour helpers `oklch`, `rgbOfOklch`, `rgbOf`, `hexOf` and
`contrast` come from `@seti/mod-api`. `mods/blobs/` is the example of both.

### Channel sources

A mod adds a sender a webhook can take, or a script a new poller can start from, with a
`channelSources` entry in its manifest and a registration in its server half. A webhook source
declares how its sender signs (`signature.header` and `prefix`), the header with the sender's
delivery id, whether Seti issues the secret or the sender does, and the event kinds it reports.
Seti verifies the HMAC-SHA256 signature itself before the mod's `parse` runs, and signs the
mod's `sample` for the Test button, so the mod never sees a secret.

```ts
api.registerWebhookSource('github', {
  parse: (payload, headers) => ({ kind: 'ignore', reason: 'ping' }),
  sample: () => ({ headers: { 'x-github-event': 'ping' }, body: '{}' }),
})
api.registerPollerTemplate('feed', { script: FEED_SCRIPT })
```

Each source is named `<mod>.<id>`, such as `github-webhooks.github`; `generic` and `blank` are
Seti's own, as are the catalog senders such as `linear` and the user's `custom` ones, which are
data and need no mod ([Webhook senders](setup.md#webhook-senders)). Write a mod only for a
sender that needs code, such as one that tracks states or signs something the definition cannot
describe. While the mod is off its sources leave the New menus, and its webhooks refuse every
delivery with "The <mod> mod is off" until it is on again. `mods/github-webhooks/`,
`mods/sentry-webhooks/` and `mods/poller-templates/` are the examples.

### The sky

The daylight band is part of Seti: `ui/src/components/sky/` draws the day from midnight to
midnight, the sky's colour by the sun, the sun's path, the sun, the moon with its phase, the stars,
hour ticks and sunrise and sunset, at the user's place or the time zone's city, with no mod and no
lookup. A bundled mod draws into it through the `sky` point; `mods/weather/` is the one that does.
Declare one entry, then register it:

```tsx
api.registerSky({ id: 'weather', Layer: WeatherLayer, useReport, useLocation, Today, settings: ['weather', 'units'] })
```

`useReport(day)` is a hook Seti calls once per band with the day's `start` and `end`, `now` and
`location`. It returns the reading: `state` (`off` while the mod's own switch is off, `loading`,
`none` when there is nothing to show, or `ready`), `words` such as "Light rain, 14 C", an `icon`,
the `source` it comes from, and `clearness(offset)` and `veiling(offset)` along the day (0 at
midnight, 1 at the next), by which Seti dims the stars and greys the sun. `Layer` draws over the
sky and under the sun and moon, inside the band's fade, only while the reading is `ready`; it gets
the `day`, the band's `plot` (`width`, `height`, `x(offset)`, `y(altitude)` and `horizon`), the
sun's `altitude(offset)`, the `darkness(offset)` that shows stars, solar `noon`, the `stars` Seti
drew and `reducedMotion`. The day runs from `x(0)` to `x(1)`, which in the sky bar sit inside
the band's ends, so a layer places anything bound to a time with `x` and only the sky itself takes
the full `width`. `useLocation` returns the place the user set, or null for the time
zone's city. The sky bar names the time and, while the reading is `ready`, its `icon` and `words`
beside the band, and the band or the words open Today. `Today` draws the mod's part of it
while the reading is not `off`: with `part: 'hours'` the hours ahead, with `part: 'facts'` rows such
as the wind, each drawn with the `Fact` Seti passes. `settings` names the mod's own settings Today
offers, drawn and saved as its settings page does; Today also links to that page. The first sky mod registered draws; Seti's registry is `skyEntries` in
`ui/src/components/sky/sky-entries.ts`. The sky bar draws the band always.

### The UI half

A mod with a UI half adds `ui.tsx` to its folder, exports it as `./ui` from its package, and lists
it in `ui/src/mods/bundled.ts`; a test fails when the folder and the list disagree. A mod with no
server half, such as `mods/previews/`, exports `./seti-mod.json` and lists `{ manifest }` in
`BUNDLED_MODS`, so the server still knows it.

```tsx
export const weatherUi = defineMod({
  manifest,
  ui: (api) => {
    api.registerStatusBarItem({ id: 'now', view: WeatherNow })
  },
})
```

`registerSection`, `registerView`, `registerDock`, `registerStatusBarItem` and `registerFileViewer`
take the id of an entry the manifest declares, and `registerFenceRenderer` a fence language it declares. `registerView` places a view the manifest puts in `about`, a
part of Settings, About, or in `navBottom`, under the sidebar's sections. A `navBottom` view gets `layout`: `drawer` in the menu drawer of a narrow
screen, where the views share the height the sections leave and keep at least 10rem while the
sections scroll; or `rail` in the 48 px icon rail of a wide screen, where a view fits an icon
button. A rail view may float a window of its own over the page with fixed positioning at
`z-50`, which is above the page's docks and panels and under Seti's dialogs, menus and toasts.
`mods/text-pad/` is the example. `registerNews` puts a dot on
the way to an `about` view while its signal is on. `registerDock` draws a view the manifest places
in `agentDock` over an agent's chat: it takes the agent's right panel, the slot Files, Terminal
and Processes share, which covers the screen on a phone, and a layout's panel in a layout. Seti draws its frame, with the view's icon, title, `description` and a close
button, and Esc closes it; `api.agents.openDock(agent, id)` opens it, again to focus it, and
`onClose` runs when it closes or the agent's view goes away. A dock whose view lists `needs` never
opens over an agent whose runtime lacks one. `api.agents.send(agent, prompt, files?)` messages an
agent as the user, with files attached as the reply box attaches them: each `{ name, body }`
uploads, an image reaches the model as an image, and `[name]` in the prompt marks where the file's
path goes (else it follows the prompt). `api.agents.createFile(agent, path, text)` writes a new text
file in the agent's working folder, or its workspace folder when the working folder is read-only,
and answers where it landed, or null when a file is already there; `api.agents.openFile(place)`
shows the agent with the file open in its Files, and `api.agents.useList()` is the agents the list
shows, for a view that asks which agent.
`api.kit.windowPlace(key, size)` and `api.kit.FloatingWindow` give a view the pad's kind of window
over the page, which the user drags and resizes and each device keeps by `key`; `mods/text-pad/`
opens its pad in one, with its tabs as the window's `header` in place of the title. The window is
rounded on the card surface, and a `navBottom` view sits in the sidebar's row
of tools on a wide screen and under More on a phone. Both are the user's own file writes and opens,
audited as Files' are. `api.stream` reads one of the mod's `stream` routes. `mods/side-chat/` is the example. `registerSettingsPage` replaces the page Seti
draws from the mod's settings. `api.request` calls the mod's own routes, `api.poll` polls one
while a view reads it, `api.useSettings` and `api.saveSettings` read and save its settings on the
server, `api.kit` holds Seti's buttons, fields, toggles, dialog (which gives focus back to where it was when
it closes), status item, markdown, transcript lines and failure toast, and `Page`, which draws a
section as Seti draws its own: the title and its actions over one scrolling column, as a settings
page reads; `mods/dreaming/` uses it. `api.onDispose` takes anything else to undo. `registerAgentsLayout` adds a way to show several
agents at once for a view in `agentsLayout`: the Agents section shows it instead of one agent while
it is on, at most one layout is on, and a view with `phone: false` never shows on a narrow screen.
`registerTerminalSource` lists the mod's terminals beside the device's own.
`api.terminals.target()` names the terminal the user works in: the one they last focused or used
the bar of while it shows, else the only one showing. `api.terminals.paste(terminal, text)` puts
text at that terminal's prompt and never presses Enter. It refuses, with a reason and a line to
show, unless it runs inside the user's own click or key press (`gesture`), names `target()`
(`target`), has text (`empty`) without control characters (`control`), finds the shell connected
(`closed`), and, for several lines, finds bracketed paste on so the shell runs nothing as it lands
(`lines`). A timer, a stream event, an agent or the EA therefore never types into a shell; only
the user does, and the runbook in `mods/text-pad/` copies the text when a paste is refused. `api.agents` and
`api.terminals` give a layout Seti's agent view, frame, Files dock, list pieces, terminal
views and the `terminalBar` icons for a terminal panel's header (`Actions`); `api.panels.markers` mark its panels for the focus API. The sidebar holds the agents list beside a
layout. The server half's
`api.workspaces.grids` keeps a layout per workspace with the bundled-only `workspaces.layout`
capability, and a route's `request.caller` says whether the user, the EA or an agent sent it.
`mods/grid/` is the example: a core mod, on by default, that shows agents and terminals side by
side. With it off, every device shows one agent at a time, its chords and toggles are gone, and the
saved layouts stay in Seti's table for when it is back. Views use Seti's theme tokens, never raw colours, and a
view the manifest marks `phone` must work on a phone, with a phone spec beside its desktop spec.

### Sidebar cards

A bundled mod can show one card in the sidebar of a wide screen, directly above the EA row, for
something the user glances at, such as what they are doing now. Declare a view with
`"where": "sidebarCard"` and `"phone": false`, then register it with the same id:

```tsx
api.registerSidebarCard({ id: 'now', view: NowCard, compact: NowMark })

function NowCard() {
  const now = useNow()
  if (now === null) {
    return null
  }
  return <api.kit.ChangingText text={plainLine(now.title, 60)} track="status.now" hint />
}
```

Seti draws the card's frame, rounded on the card surface, and mounts the view inside it behind
its own error boundary, so a card that throws shows a small reload mark and the sidebar keeps
working. A view that renders nothing takes no room, so an idle mod shows no card at all; Seti
reserves no space and animates nothing as a card comes and goes. The card sits under the agent
list, so a card that appears or grows takes room from the list's bottom and never moves an agent.
In the collapsed rail Seti mounts `compact` in place of the card, an icon-sized element that says
the rest in a `kit.Hint`; without `compact` the rail shows nothing. A mod places at most one card,
and the sidebar shows two at most, of the mods first by id. A phone mounts no card: give the phone
a `section` view instead, which More lists. Only bundled mods place a card, since it sits in Seti's
own sidebar rather than in a frame; Seti refuses a third-party manifest that declares one.

`kit.ChangingText` is the line agent rows use: when its `text` changes it writes the new text in
while the old one fades, and `track` names the line, such as `<mod>.<name>`, so a remount is not a
change. `kit.Popover` opens a panel from a trigger, such as a card's details (`Root`, `Trigger`
and `Content`). Text written by someone outside Seti, such as a meeting title, goes through
`plainLine(text, max)` from `@seti/mod-api` before it shows: it removes control, invisible and
direction characters, puts the text on one line, and cuts it to `max` characters (80 by default),
the same cleaning request cards give outside text. `mods/sample/` places a card behind its `card`
setting, and `mods/rich-status/` shows what the user is doing now from their calendar, with a
`section` named Today for the phone, `userOnly` routes, Wispr Flow read through `mcp.read` and
Spotify read through `oauth.read`, with its setup drawn on `api.signIns`.

### Transcript blocks

A bundled mod can draw blocks inline in an agent's transcript, among the agent's own rows, such as
the side chat's asides. Declare a `transcriptBlocks` entry (`id`, `title`), then register a source
with the same id:

```tsx
api.registerTranscriptBlocks({
  id: 'asides',
  watch: (agent) => store.watch(agent),
  blocks: (agent) => store.view(agent).blocks,
  subscribe: (agent, listener) => store.subscribe(agent, listener),
  refresh: (agent) => store.reload(agent),
  view: AsideBlock,
})
```

Seti calls `watch` while the agent's transcript shows and the stop it returns once it goes, so the
mod fetches its blocks only then. `blocks` lists the agent's blocks as `{ id, at }`, oldest first
and the same array until they change, and `subscribe` says when they change for that agent alone.
Seti places each block before the first row stored after its `at` and draws it with `view`
(`{ agent, id }`) behind its own error boundary. After the server half changes an agent's blocks,
`api.transcript.refresh(task)` sends a content-free `blocks` event on the transcript's stream and
the UI calls the mod's `refresh`. `mods/side-chat/` is the example.

### File viewers

A `fileViewers` entry says which files a viewer shows: `extensions` Seti does not know, or, for a
bundled mod, `kinds` of Seti's own (`mermaid`, `csv`, `spreadsheet` and `pdf`), whose files keep
their kind, icon and share page. `text` says the viewer shows the file's text, which Seti reads for
it up to 2 MB; `maxBytes` is the largest file it takes; `source` adds a Source toggle that shows the
text instead; `whileEditing` shows the saved file under the editor; `page`, bundled only, has
Seti serve its extensions to a frame as sandboxed pages through `?preview=1`; and `saves`, bundled
only and for a text viewer, says the viewer edits and saves the file itself, so Seti shows it in
place of its own editor (Source stays), and Files' New file menu offers New <title>, which names
the file with the viewer's first extension and opens the viewer on it. Another mod or Seti
cannot hold an extension or a kind a running mod holds, so a second claim keeps that mod off.

```tsx
api.registerFileViewer({ id: 'pages', load: async () => import('./PdfView').then((m) => m.pdfView(api.kit)) })
api.registerFenceRenderer({ language: 'mermaid', load: async () => import('./Fence').then((m) => m.fence(api.kit)) })
```

A fence renderer may also give `snapshot`, which draws a fence as a standalone SVG for a share
page in the `light` or `dark` scheme, or answers null. A share page runs no script, so when the
user shares a Markdown file the share dialog calls it for each fence of that language and the
server rasterizes the drawings into the page; a file whose kind is the fence's language, such as
a `.mmd` file, is drawn whole. The drawing should use colours for a plain page and SVG text in a
common sans font, since the server draws text with DejaVu and Liberation fonts. Without
`snapshot`, or with the renderer switched off, a shared fence shows as code.

A viewer gets the file's name, kind, size, change time, `url`, `download`, `page`, `text`, the
`line` a search opened it at, whether the user is `editing` it, its `place` (the agent, root and
path), and the `theme`, whose `key` changes with the theme. A viewer that `saves` also gets the
`hash` of `text` and `save(text, baseHash)`, null while the file is read-only, which writes only
when the file on disk still has `baseHash` and answers the new hash, or null when the file changed
since; Seti then reads the file again and hands the viewer its new `text` and `hash`, so the viewer
decides whether to show it or ask, as `mods/draw/` offers Reload or Keep; `load` makes the viewer its own chunk, fetched the first time a file opens.
`kit.ViewerActions` puts buttons in the file's header and `kit.fetchRaw` loads `url`. The header is
the file's one bar, so a note about how the viewer shows the file goes there too, as
`kit.InfoMark` with a short `label` and the note as `text`: hover or focus shows it, a tap on a
phone, and screen readers read it as the mark's description; `mods/html-preview/` says how a page
previews this way. A lazy viewer
that draws with the kit takes it from a function its chunk exports, as `mods/previews/` does. Seti picks a
file's viewer in this order: an enabled mod's viewer of its extension, then of its kind, each only
within its `maxBytes` and on a phone only when it says `phone`. With none, a text
file opens as text and any other file offers its download; when a bundled mod that is off would
show it, a line names the mod with a Turn on button. `fenceRenderers` does the same for Markdown
fences of a language, which otherwise show as highlighted code. `mods/sample/` registers a viewer
for `.samplenote` files and a renderer for `sample` fences.

A viewer or fence renderer may name a `setting`, a boolean setting of the same mod, as its switch:
Seti registers it only while that setting is on, and adds or removes it as the setting changes,
with no restart. A file whose viewer is switched off falls back as above, and its line names the
switch and opens the mod's settings at it. Only a bundled mod's viewers take a switch, and a page
viewer never does.

`mods/previews/` is the bundled viewer of Seti's own kinds (PDFs, CSV files and workbooks, and
Mermaid diagrams, each behind its own switch and loaded as its own chunk), and reads workbooks in
a Web Worker that `ON_DEMAND_ASSET` in `ui/vite.config.ts` keeps out of the precache.
`mods/html-preview/` is the `page` viewer of `.html` and `.htm`: the frame and its Scripts toggle
are the mod's, while the route that serves the page and its security policy stay Seti's.

### Theme mods

A theme mod adds colours and nothing else: a folder with `package.json`, `seti-mod.json` and a CSS
file of token values, with no code. `mods/claude-theme/` is the one to copy, and
`mods/catppuccin/` adds flavours and accents. The manifest's `themes` entry names the theme's
`id`, `title`, `tokens` file and a light and dark `swatch` of `background`, `primary` and
`foreground` in hex.

The theme's id is `<mod>.<theme>`, such as `dusk.dusk`, and every rule in `tokens.css` starts with
`:root[data-theme='dusk.dusk']`, adding `.dark` for dark values. It defines every token
`ui/src/components/theme/themes/default.css` defines, the layout's tokens included: `--attention`
for what needs the user and `--attention-foreground` for text on it, `--running` for what runs,
`--sidebar` for the sidebar surface and `--destructive-foreground` for text on a failure. A theme
that leaves these five out gets its own `--primary`, `--primary-foreground`, `--foreground`,
`--card` and `--success-foreground` in their place. A theme may offer `flavours` (dark palettes,
set as `data-flavour`) and `accents` (set as `data-accent`), each a list of options with a
fallback; `mods/catppuccin/` shows both. `schemes` pins a theme to light or dark alone.

The surface heights in `ui/src/components/theme/themes/elevation.css` mix their colours from a
theme's `--card`, `--sidebar`, `--background` and `--foreground`, so a theme gets them without
defining them. A theme may still set them: `--surface-raised` and `--surface-sunken` for the
surfaces, `--edge-raised` and `--glint-raised` for a raised card's edge and top highlight, and
`--elevation-ink` with the `--shade-*` colours for its shadows.

The package exports `./seti-mod.json` and `./tokens.css`. List the manifest in `THEME_MODS` in
`server/src/mods/bundled.ts` and the tokens in `THEME_TOKENS` in `ui/src/mods/bundled.ts`; tests
fail when either list and the folder disagree. `themes.test.ts` checks every theme in `mods/`:
each token in each scheme, AA contrast for text and marks in every flavour and accent, agent
colours on its surfaces, and a swatch that matches the colours it shows.

### Styles

A bundled mod may add stylesheets with `styles` entries, each naming a CSS file beside its manifest:
`{ "id": "emoji", "file": "emoji.css" }`. The UI adds each one to the page as the mod starts and
removes it as the mod stops, so turning the mod on or off needs no reload. Seti bundles the CSS as
its own chunk, listed by `<mod>.<style>` in `MOD_STYLES` in `ui/src/mods/bundled.ts`, and fetches it
only while the mod is on; a test fails when that list and the manifests in `mods/` disagree. A
third-party or theme mod cannot add styles.

Seti's font stacks name a `Seti Emoji` family after the text font and before the platform's own, so
a style that declares an `@font-face` of that family, with a `unicode-range` of emoji, draws emoji
everywhere text is drawn, fields and the terminal included. `mods/twemoji/` does this with a
COLRv0 colour font, which Chromium and Safari both draw.

### Testing

`mods/sample/` uses every contribution point Seti takes from mods except channel sources, which
the three channel source mods show, and styles, which `mods/twemoji/` shows. `server/src/mods/host.test.ts`
shows how to turn a mod on and off in a test and check that it leaves nothing behind, and
`e2e/tests/mods.spec.ts` does the same in the browser. `mods/weather/forecast.test.ts` runs a
server half on a fake `ServerModApi`, and `e2e/tests/weather.spec.ts` turns a bundled mod off and
on again in the browser. The sample loads only with
`SETI_TEST_MODS=1`, which the e2e suite sets.

With the same switch Seti also loads `view-test` (`server/src/mods/frames/view-test.ts`), a
third-party mod with sandboxed views in a section, an agent tab and the side panel, and a file
viewer, whose pages Seti serves from memory. `e2e/tests/mods-views.spec.ts` drives its bridge.
