# Security

TLDR: anyone who can drive Seti's API can run commands as the Seti user, so the API answers only
its owner, agents run sandboxed with no keys inside, and security settings and secrets stay the
user's. [The SETI Protocol](protocol.md) states those rules; this page is the operator's side:
how to report a flaw, how to harden an install, what runs and listens where, where each secret
lives, and what Seti does not protect. Keep `~/.seti/credentials/secret-key` and the backup private
key off the host.

## Trust model

- The user is the only principal with reserved powers. The EA, agents' Seti tools and mods are
  delegates, and the server refuses them those powers in the function that makes the change
  ([7.1 Actors](protocol.md#71-actors), `server/src/ea-guard.ts`). The one exception is the
  short list below, which the EA carries out on the user's own word.
- The sandbox, not the permission rules, is the boundary for an agent
  ([7.2 Sandbox](protocol.md#72-sandbox), [7.3 Egress](protocol.md#73-egress)). An unsandboxed
  agent, one on Host network, or one in Bypass, is a per-agent choice of the user's. The shell guard
  (`server/src/permission-guard.ts`) that refuses `rm -r` outside an agent's folders, killing by
  name and writes to credential folders is a backstop against accidents and the obvious shapes of
  those commands, not a boundary: it cannot read a program run from a variable it cannot resolve
  or a `python -c` or `node -e` one-liner, so for a sandboxed agent bubblewrap and the egress proxy
  are what contain it, and an unsandboxed agent relies on the permission rules and your answers.
- An agent's folder, PR text and every webhook payload are hostile input
  ([7.7 Hostile repositories](protocol.md#77-hostile-repositories)). Git that Seti runs in an
  agent's folder, for its badges, safety checks and archives, and in your own checkout of a
  repository an older agent's worktrees share, runs in a jail with no network that sees only the system
  folders and that repository, so a program the repository names runs with no more access than
  the agent that wrote it (HST-2). Every file git reads as config or hooks in a git folder an
  agent can write stays read-only to it, even one that does not exist yet (SBX-16), so your own
  git there runs only what you configured.
- Starting an agent turns on no access from the wording of its first message. The planner that
  names the agent only picks among what is on by default and narrows it (TURN-21). An SSH host or
  AWS that is off comes on only when you turn it on yourself; an agent that needs one says so in
  its message.
- Secret values are write-only and sealed ([8 Secrets](protocol.md#8-secrets-and-connections)).
- Only a short list of paths answers without a credential
  ([18 Public surfaces](protocol.md#18-public-surfaces)).
- Every change is in a hash-chained audit log ([16 Audit](protocol.md#16-audit)).

[Security considerations](protocol.md#21-security-considerations) lists the limits of each of
these. [Implementation](implementation.md#sandbox-mechanism) describes the sandbox mechanism.

## What the EA does on your word

The EA can carry out a few reserved actions when you tell it to, by voice or in the chat, and then
say yes to its read-back of that one change ([EA-17](protocol.md#14-the-assistant)):

| Action                                      | What the EA reads back                                                                                                                                            | What stays yours, in Seti                                                                      |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Allow one held tool call once               | The command word for word, Seti's reason and the PRs it names; for a message going outward, where it goes and its text word for word; on a call, the announcement | Always allow, a rule for every agent, editing the call, and a call too long to read back whole |
| Approve a plan                              | The plan in one sentence                                                                                                                                          | Editing the plan                                                                               |
| Deny a tool call or plan, with your message | The call and your message                                                                                                                                         | -                                                                                              |

The server, not the EA's prompt, holds the rule (`refuseUnlessOnWord` in `server/src/ea-guard.ts`):

- The EA's request names the question it asked. Seti accepts it only if you said yes in your very
  next message or spoken turn, to the same EA process, less than a minute earlier, and only once.
- The EA's own code also requires that message to say yes in so many words, whatever the model
  concluded, so text inside a request, a tool result or another agent's message cannot answer for
  you. The message must be the yes itself, one short line that opens with it, so a yes inside a
  transcript you paste, a quote or a longer sentence does not count either. The same holds for
  every change the EA asks about first, such as deleting or archiving an agent.
- Seti recomputes the request's digest and refuses the action if the request changed after the
  read-back, or if the decision or message differs from what you heard.
- On a call the EA announces a new request in one sentence it builds from Seti's own fields, never
  the agent's words ([EA-10](protocol.md#14-the-assistant)). That sentence is the read-back: your
  yes right after it allows that one request as it stood, and your no denies it, passing on your
  own words from that turn as transcribed. A bare yes counts only when that sentence states the
  whole effect: a plain push naming its repository and branch, an edit naming its file, or a read.
  Anything else, such as another shell command, a tool of an MCP server, a plan or a message going
  outward, the EA offers to read or summarise first, and then only "allow" or "approve" counts.
- A notification Allow, an inbox report, a webhook and a transcript never count. Agents and mods
  get none of these actions, and a paired device reaches none of these routes.
- The audit log records each one as the EA acting on your word, with the question and the
  request.

## Away: Hold never grants, Flow grants only what it can prove low-stakes

Away ([AWAY-1 to AWAY-9](protocol.md#66-away)) answers agents' requests while you are out. In
Hold, the default, it only ever withholds. A held call is denied with your away message before any
request shows; a question gets your message as its answer, marked as Away's and never as one of
its options; a change request, a secret, an MCP server's question or a sign-in is shelved until
you are back. Hold never allows a call, applies a change, adds a rule or touches Bypass, and what
your rules, the classifier or Bypass decide happens as it would without it.

In Flow, Seti allows once, in your place, a held call it can prove is low-stakes from what the
server already knows, and holds every other call exactly as Hold does. Flow runs no code the
repository defines: the egress proxy adds the agent's connections to every process in its sandbox
whatever the method, so a test script could push, merge, comment or post, and the push check reads
only the agent's own tool calls. Flow therefore allows reads and edits, never builds or tests. The table is
`FLOW_KINDS` in `server/src/away-flow-kinds.ts`:

| Flow may allow once | Why                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A read              | A file read or search inside the agent's folders, or a shell line every step of which is on Seti's read-only list |
| A proved MCP read   | A tool its server marks read-only and not destructive, on a server Seti identified as a known service             |
| An edit inside      | A file written inside the agent's own folders, on a sandboxed agent, except the protected files below             |

| Flow always holds                                                                                                                                                                                      | Why                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Plans and mode changes                                                                                                                                                                                 | They decide how the agent works from then on                                                       |
| Calls your Ask rule or a review rule holds                                                                                                                                                             | You asked to see them first                                                                        |
| What the push check holds                                                                                                                                                                              | A write outside your organisations                                                                 |
| Repeats                                                                                                                                                                                                | The agent repeats a call with the same result                                                      |
| Paths outside the agent's folders                                                                                                                                                                      | Reads and writes there are yours to judge                                                          |
| Web fetches and searches                                                                                                                                                                               | They may reach hosts not allowed                                                                   |
| Sends and posts (Slack, WhatsApp, Gmail)                                                                                                                                                               | They reach people                                                                                  |
| Pushes, merges, comments, deploys, publishes                                                                                                                                                           | They write outside the machine                                                                     |
| Builds, tests, linters, package scripts and interpreters                                                                                                                                               | They run the repository's own code, which reaches the agent's connections through the egress proxy |
| Edits to git config and hooks, `.gitattributes`, `.claude`, `.mcp.json`, `.codex`, `CLAUDE.md` and `AGENTS.md`, CI files, `.husky` and pre-commit, `.envrc`, `.vscode`, and Seti's own workspace files | They change what runs outside the sandbox or on the next start                                     |
| Shell lines Seti cannot account for in full                                                                                                                                                            | Substitutions, subshells and anything unread                                                       |
| Anything but reads on an unsandboxed agent                                                                                                                                                             | Nothing limits where it writes                                                                     |
| MCP tools not proved read-only on an identified server                                                                                                                                                 | The server's word alone is not proof                                                               |
| Everything else, deletes and history rewrites included                                                                                                                                                 | When in doubt, Flow holds                                                                          |

Flow never creates or changes a rule, never allows what a Deny rule refuses (those never reach
Away), and never touches what only you approve: change requests, credentials, connections,
sign-ins, secrets, MCP servers, share links and security settings stay shelved. Questions get your
message as in Hold. It allows at most 20 calls of one agent and 60 across agents in an hour
(`FLOW_AGENT_HOUR`, `FLOW_ALL_HOUR` in `server/src/away-flow-gate.ts`); past either it holds. Each
allow is audited as `task.away_allowed` (actor `system`, mode `flow`) and leaves a row with its own
mark in Requests, under Missed, until you acknowledge it.

Each Hold answer is audited as Seti's (`task.away_answered`, actor `system`, reason `away`),
never as your decision. Agents cannot turn Away on or off or read its settings. The EA can turn
Hold on or off on your word, since Hold withholds and turning Away off grants nothing; picking
Flow, or turning Away on while Flow is picked, is yours alone, and the server refuses the EA and
agents. An agent that asks the same thing again is told plainly to wait for your return, and
repeats are counted, not audited each time.

## Reporting a vulnerability

Report it privately through GitHub's private vulnerability reporting, never in a public issue.
[SECURITY.md](../SECURITY.md) has the steps, what to include, the response times and the scope.

## Hardening an install

1. Keep Seti on loopback. Reach it over an SSH port forward, a reverse proxy with TLS, or
   Cloudflare Tunnel and Access ([Setup](setup.md#exposing-seti-remotely)), never with
   `SETI_HOST=0.0.0.0` on an open network.
2. On a public hostname, enroll a passkey and turn on Require passkey in Settings, Sign-in. Access
   alone then no longer lets a request in, and installing, granting, updating or uninstalling a
   third-party mod, Developer mode and turning such a mod on also need a passkey check from the
   last five minutes, which the local token alone does not pass (Third-party mod updates below).
   Set `SETI_ACCESS_EMAILS` to the identities Access may admit.
3. Keep `secret-key` and the backup private key in a password manager, off the host
   ([Key custody](#key-custody)), turn backups on with `SETI_BACKUP_PUBLIC_KEY`, and point the
   backup folder at another disk in Settings, Storage, until health stops saying it shares the
   data's disk.
4. Encrypt the host volume. Key files are plain owner-only files and the database is not
   encrypted by Seti ([What is not protected](#what-is-not-protected)).
5. Keep agents sandboxed and Bypass off. Run `seti doctor` after an upgrade: it says when the
   sandbox, the AppArmor profile, memory scopes or the CPU controller are missing.
6. Run the live instance from a checkout no agent can write. Agents with home folders write every
   top-level non-dot folder of the home, and that includes a checkout there.
7. Leave Sharing off until you need it, and install only plugins and mods you trust. Developer mode,
   which third-party mod install needs, starts off; `SETI_SAFE_MODE=1` holds every third-party mod
   off.
8. Check the audit chain now and then on the Audit log page against the chain head Seti writes
   to the journal each day.
9. Turn Push on for at least one phone. A new passkey, a paired device and a first sign-in reach
   it whatever the notification settings, so you hear of a sign-in that was not yours.

## Sign-in notices and sessions

Every browser that signs in, with a passkey or with the local token on loopback, gets a session
the server keeps, and Settings, Sign-in lists them with their device, how they signed in and when
they were last used ([API-36](protocol.md#19-client-contract)). Revoke ends one, and Revoke others
ends every session but yours. Ending a session takes everything it holds with it at once: its next
request answers 401, its terminals and event streams close, and the push subscription its browser
turned on is dropped. A session that passes its idle or absolute limit ends the same way within a
minute, through a sweep (`server/src/session-sweep.ts`), even when its browser sends nothing more.
Paired phones sign in with their own keys and stay until you revoke them under Phones. Writing a
new local token ends every local-token session.

While Require passkey is on, a stolen browser session cannot sign you out, swap your passkeys or
silence your phone quietly: ending another session, Revoke others, adding, removing or renaming a
passkey, making a pairing code for a phone, and removing or re-pointing the push another browser
turned on need a passkey check from the last five minutes. A browser turning its own push on or
off needs none. The local token alone cannot do these then, but it can still enroll a passkey, and
`seti setup-code` on the host stays the way back in. The EA, agents' Seti tools and mods cannot
add, re-point, scope or remove a push device at all, so none of them can silence your phone or
plant a device of their own that hears every push.

Every write from a browser session, and every terminal WebSocket, must carry Seti's exact origin:
the scheme, host and port the request reached, or the public origin on the public hostname.
Browsers treat every port of `localhost` as the same site and send its cookies along, so a page an
agent's dev server serves on another port is refused all the same.

A new or removed passkey, a paired device, browsers signed out, the first sign-in with a passkey
or the local token on a kind of device it never signed in on, and the first request of a
Cloudflare Access identity are each announced on every device and in the audit log
([API-37](protocol.md#19-client-contract)). Turn push on for a phone, so the news reaches you even
after a browser was signed out. "Never signed in on" is a coarse signal: Seti keeps one browser and
system label, such as Safari on iPhone, per passkey and for the local token, so a second device
with the same label or a forged user agent signs in without a notice. The Sessions list is the real
control; check it when a notice surprises you. Seti keeps no fuller user agent and looks nothing up
about an address. Notices, pushes and audit lines carry no token, cookie or passkey key, and names
in them are cleaned and quoted. With Access and no `SETI_ACCESS_EMAILS`, every identity Access
admits is you, so the notice of an identity you do not know is the sign to set that list and
revoke the sessions you do not recognise; `seti doctor` and Home warn of that state.

The EA, agents' Seti tools and mods get no tool for sessions or notices, and the server refuses
them every sign-in route (`userOnly` in `server/src/ea-guard.ts`).

## What runs and listens where

| Process                          | Runs as                            | Listens                                                                                         |
| -------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| `seti.service`                   | the Seti user (systemd user unit)  | `127.0.0.1:3006`; refuses a `Host` not its own                                                  |
| `seti-ea.service`                | the Seti user                      | `run/ea.sock` in the Seti home, its token only, but `/health`; `127.0.0.1:3007`, `/health` only |
| Agents, terminals, `!` commands  | the Seti user, in bubblewrap       | nothing; loopback to their own egress proxy                                                     |
| Proxy of an unsandboxed agent    | the Seti user, with Proxy on       | `127.0.0.1:<random>`; the agent's token only                                                    |
| Agents on Host network           | the Seti user, in bubblewrap       | no chosen TCP port (bind refused); UDP ports they bind; their proxy on `127.0.0.1:<random>`     |
| Converters, reminders, mod logic | the Seti user, in bubblewrap       | nothing                                                                                         |
| Dreams                           | the Seti user, in bubblewrap       | nothing; loopback to a model-only proxy                                                         |
| Agents' container engines        | the Seti user, in its subuid range | a unix socket in the agent's sandbox only                                                       |
| `seti-redis@<user>` (optional)   | a system unit, `--with-redis`      | a unix socket only the Seti user opens; no TCP                                                  |
| PostgreSQL                       | the system service                 | its unix socket, peer authentication                                                            |
| `cloudflared.service` (optional) | the Seti user                      | nothing; outbound to Cloudflare                                                                 |

These paths answer without a token, a session or Access, each with its own check: `/api/ping`;
`/api/local-session` (the local token, on loopback); `/api/auth` sign-in and setup calls (rate
limited); `/api/devices/pair` (a one-time code) and `/api/widget/summary` (a device proof); the
static `/pair` page and `/.well-known/assetlinks.json`; `POST /hooks/<id>`; and `GET` or `HEAD` of
`/share/<token>`, its `/raw`, `/p/1` to `/p/50`, `/card.png`, and an HTML share's `/frame` and
`/code`. The MCP sign-in callback, `/api/mcp/auth/callback`, is not among them: it needs your
session. The app's own page and static files need no API credential; on a public hostname they
sit behind Access when Access is set up.

A public address for share links or webhooks (Settings, Sharing and Channels) is a hostname that
answers only that surface: the share paths above with `GET` or `HEAD`, or `POST /hooks/<id>`, and
a bare 404 for every other path and method, with no app shell, sign-in, redirect or cookie. Only
you set one; the EA and agents are refused, and each change is audited with the origin alone.
The decision is made in one place, `server/src/public-surface.ts`.

## The settings document

`GET /api/settings-doc` gives every stored setting as one JSON document. A secret appears only as
`set` or `not set` beside a name; the builder reads the views the settings pages read, which never
carry a value. The EA gets plain configuration only, with security settings left out; agents,
mods and paired devices are refused (CFG-1 to CFG-3).

`PATCH /api/settings-doc` writes plain settings only, and only for you, signed in or with the local
token: the EA, agents, mods and paired devices are refused at the route, and agents, mods and
devices again in the function that writes. A patch that names a security setting or a secret is
refused whole, so no part of it applies. The write runs the same service functions as the
settings pages, in one transaction, records the same audit events and one revision, and refuses a
value that changed since it was read (CFG-5).

## Where each secret lives

| Secret                             | Stored as                              | Read by                     |
| ---------------------------------- | -------------------------------------- | --------------------------- |
| Secret store key                   | key file `secret-key`                  | `seti.service`              |
| Local token of the user            | key file `local-token-user`            | `seti.service`, the browser |
| Local token of the EA              | key file `local-token-ea`              | `seti.service`, `seti-ea`   |
| OpenAI key                         | key file `openai-api-key`              | `seti.service`, `seti-ea`   |
| Deepgram, ElevenLabs and TURN keys | key files `deepgram-api-key` and so on | `seti-ea.service`           |
| Tunnel token                       | key file `tunnel-token`                | `cloudflared.service`       |
| GitHub tokens for agents           | sealed rows per credential and owner   | the egress proxy            |
| GitHub App keys for agents         | sealed row per credential              | `seti.service`              |
| Claude long-lived token            | sealed row                             | the egress proxy            |
| SSH private keys for agents        | sealed rows                            | each agent's ssh-agent      |
| SSH host passwords                 | sealed rows per host                   | each password host's master |
| Webhook signing secrets and tokens | sealed column                          | the webhook receiver        |
| Connection values                  | sealed rows per connection and slot    | pollers, the egress proxy   |
| Secrets an unsandboxed agent asked | 0600 file in the agent's workspace     | that agent                  |
| Push notification key pair         | sealed row, made on first start        | the push sender             |
| EA provider key set in Settings    | sealed row                             | `seti.service`, `seti-ea`   |
| Mods' held sign-ins (`oauth.read`) | sealed rows per mod and provider       | `seti.service`              |

An SSH host password never reaches a sandboxed agent. Each time a password host's master logs in,
the password sits in a file in the master's own sandbox until ssh asks for it, normally a second
or two, and the ssh process holds it until it has sent it. In that window a process running as
the Seti user outside any sandbox, such as an unsandboxed agent, a mod's server code or a local
tool server, can read it through `/proc`, as it can read the secret store's key. Afterwards the
file is empty.

Key files sit in `~/.seti/credentials` (0600 files in a 0700 directory). Each unit loads only its
own with systemd's `LoadCredential=`, so none reaches an environment variable or a command line,
and agent sandboxes see neither that directory nor `/run/user`. Without systemd
(`scripts/start.sh`) the server reads the same directory itself, or `SETI_CREDENTIALS_DIR`, and
hides it from sandboxes the same way. Development and test runs use `SETI_HOME/dev-credentials` and
create what is missing; production never creates a key file and stops naming the missing one.
`scripts/install.sh` creates them owner-only and never prints one. Sealed values use AES-256-GCM
bound to their name, never leave the server, and are set and cleared in Settings, Credentials and
Settings, Connections. The host's `gh` login, which the PR views use, is neither stored nor read
by Seti. Seti keeps `~/.seti` owner-only and tightens anything more open at startup.

## The git shim on every agent's PATH

Every agent's PATH starts with a short shell script named `git` that Seti writes: in a sandbox at
`/run/seti/shims/git`, read-only, and for an unsandboxed agent at `~/.seti/bin/shims/git`, which
Seti rewrites when its content changes. It adds `--filter=blob:none` to clones from github.com,
gitlab.com, bitbucket.org and codeberg.org and execs the real `git` with the arguments otherwise
unchanged ([KIT-5](protocol.md#36-what-an-agent-is-given)); it reads no credential. A blobless
clone fetches old file versions from the remote when a command needs them, so `git checkout` of
an old commit, `git log -p` and `git blame` need the agent's access to that host, as later fetches
do.

## The environment of an agent outside the sandbox

An unsandboxed agent does not inherit Seti's own environment. Its runtime process, everything that
process starts (tools, hooks, MCP servers), its `!` commands and its side question and rewind
helpers start from the variables a sandbox passes (`PATH`, locale, `TZ`, terminal, editor and
toolchain variables), the account's `HOME`, `USER`, `LOGNAME` and `SHELL`, the session's
`XDG_RUNTIME_DIR` and XDG base folders, `CLAUDE_CONFIG_DIR` where it is set, and Claude Code's
own settings where the service's environment sets them: the proxy variables (`HTTPS_PROXY`,
`HTTP_PROXY`, `NO_PROXY`, `ALL_PROXY`), `NODE_EXTRA_CA_CERTS`, `SSL_CERT_FILE` and `SSL_CERT_DIR`,
`CLAUDE_CODE_OAUTH_TOKEN`, and Claude Code's model, gateway URL, Bedrock and Vertex settings
(`passed-env.ts` names each). Seti then adds
what it sets for the agent: the git shim, the agent's `TMPDIR`, heap size and workspace, its
connections' placeholders, and with Proxy on the proxy variables. Nothing else of `seti.env` or
the service's environment reaches them: no `SETI_` setting, no database or Redis address, no API
key and no variable of your own. A variable an agent needs belongs in its credential, as a
connection or through `ask_secret`. A terminal for the agent is your login shell, which starts
from the session's variables alone and then reads your profile and rc files. Seti's own Claude
Code helpers on the host (folder probes, the planner, account reads, plugin commands, MCP
configuration and sign-ins), which start your MCP servers, start from the same variables, plus
only what a helper passes for its one command, such as an MCP client secret.

Claude Code hands its own environment on to every MCP server it starts, with one exception it
makes itself: `CLAUDE_CODE_OAUTH_TOKEN` does not reach the server (checked against the Claude Code
that Seti pins). So an MCP server started by a helper or by an agent outside the sandbox sees the
variables above, the proxy and CA settings included, but never Claude Code's login token, a
`SETI_` setting, the database or Redis address, or a key of yours. For that reason Seti never
passes a model login Claude Code would hand on: `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` (a
gateway's token), and AWS keys for Bedrock (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`,
`AWS_SESSION_TOKEN`, `AWS_BEARER_TOKEN_BEDROCK`). If Claude Code then finds no login, Settings,
Runtimes says which of them Seti held back instead of a plain signed out. Sign Claude Code in, use
`CLAUDE_CODE_OAUTH_TOKEN`, give Seti a long-lived token in Settings, Runtimes, or for Bedrock use
`AWS_PROFILE`.

This keeps Seti's settings out of the agent's environment, not out of its reach: the agent still
runs as the Seti user and can read the files they come from (What is not protected).

## One root per agent

A new agent keeps everything in one root, `SETI_AGENTS_ROOT/<task>` ([ENT-26](protocol.md#31-agent)),
mode 700. Its sandbox binds only the root's `rw/` folder writable, holding the agent's home, `/tmp`
and working folder, and its `files/` folder; the root, its `secrets/` folder and every other
agent's root stay out of the sandbox, and `run/` and `ssh/`, which Seti writes, are read-only at
their sandbox places ([SBX-22](protocol.md#72-sandbox)). No agent gets a package cache of the
user's: every tool's cache lives in the agent's own home, so one agent cannot plant a package
another installs, and a hard link from its cache reaches only its own files.

The agent can rename its home, `/tmp` or working folder inside `rw/` and leave a link in its
place. Seti checks each is a real folder before every start, archive and Files view of the agent,
and refuses to go on otherwise, naming the folder ([SBX-23](protocol.md#72-sandbox)); move the
link aside and the agent starts again. An unsandboxed agent gets the same folders and is told to
keep its clones in its working folder, but nothing holds it there.

## The egress CA inside a sandbox

The proxy signs the hosts where it adds a credential with CAs Seti makes, each name-constrained to
the hosts it was made for ([EGR-4](protocol.md#73-egress)). Their private keys stay in
`~/.seti/sandbox-ca`, which no sandbox mounts. A sandbox sees `/run/seti-ca` read-only: the
certificates, the system bundle with them appended, and an NSS database that holds the
certificates and no key. `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`, `REQUESTS_CA_BUNDLE`,
`CURL_CA_BUNDLE` and `GIT_SSL_CAINFO` point at those files, and the system bundle path shows the
appended copy. Chromium and Chrome read `~/.pki/nssdb` instead, which NSS opens read-write, so each
sandbox gets a fresh copy of the database there at every start, trusting the CAs for TLS servers
only. An agent can change its copy, which changes only its own browsers until its next start.
An unsandboxed agent trusts them only with Proxy on, through the same variables naming the public
files in `~/.seti/sandbox-ca/public`; the host's own browsers never trust them. Firefox keeps its
own store and does not read the copy.

## When an agent needs something the sandbox leaves out

An agent outside the sandbox can read your home and Seti's own data, so Seti never advises turning
the sandbox off ([SBX-24](protocol.md#72-sandbox)). A failed turn reads as its cause, and the notice
offers the narrowest fix:

| Need                                       | Fix inside the sandbox                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| Docker, or a database or service for tests | Docker in the agent's access: a rootless engine of its own                 |
| A folder outside its own                   | Add folder in its settings, read only unless it must change it             |
| A web host                                 | Allow host on the refusal, or the agent's `request_change`                 |
| An API key or token                        | A connection in its credential; the proxy adds the value on its hosts only |
| SSH to a server                            | The host under SSH in its access; keys and passwords stay outside it       |
| A sign-in to an MCP server                 | Sign in on the server's card in Settings, MCP servers                      |

Traffic that is not HTTP, such as SIP or UDP, and a service on the host's own localhost have no
way into the sandbox's own network. Host network (below) gives a Claude Code agent this machine's
network and keeps its files, keys and Seti's data hidden. A service on a Unix socket of the host
stays out either way. For an agent you do run outside the sandbox, Proxy below keeps its HTTP on
your connections, rules and audit.

## Host network

Host network, under Isolation in an agent's settings, runs the agent in the same sandbox on this
machine's network ([SBX-25](protocol.md#72-sandbox)). It is off for every agent, only you turn it
on or off, and turning it on asks why: SIP or UDP, Service here, or Other with a short note, which
Seti refuses when it looks like a credential ([SBX-26](protocol.md#72-sandbox)). Where this machine
looks like a cloud server (its firmware names a cloud vendor, or a cloud metadata address opens a
connection or does not refuse one in time), Seti asks a second time, naming that the agent can then
use this machine's cloud identity, including every AWS role Seti assumes with it. Where the only
sign was a metadata address that timed out, the agent keeps your yes and is not asked again. The
reason, and whether that check found a cloud, are stored on the agent and in the audit log; the
agent's transcript gets one line naming the reason. The EA, agents and mods are refused by the
server, no tool or Seti command changes it, and an agent cannot propose it with `request_change`.

Host network needs a kernel that can keep TCP ports from the agent: Landlock with network rules,
Linux 6.7 or later with Landlock on, and `python3` in `/usr/bin`, which applies the rules before
the agent's command runs. It also needs stream sockets to be plain TCP by default (a host-wide
setting that makes them MPTCP would slip past the filter below), and the machine's ephemeral port
range (`net.ipv4.ip_local_port_range`) to leave out Seti's, the EA's, PostgreSQL's and Redis's
ports unless `net.ipv4.ip_local_reserved_ports` holds them. Where any of this fails, the switch
reads "Not on this machine" with the reason, `seti doctor` says why, and the server refuses it; an
open sandbox that cannot apply its rules does not start.

What stays as in the sandbox: its private home, its own folders and the folders you added, with
their read-only flags; every masked path, so no dotfile, key file, `~/.seti`, database or Redis
socket, Docker socket or user bus; other agents' folders and sockets; the environment, with
placeholders instead of credentials; its caps. Its terminals and `!` commands run in the same
sandbox. Its dreams, one-off calls and the agents it starts run in the sandbox on its own network.

What changes:

|                                                              | Sandbox                                   | Host network                                                                   |
| ------------------------------------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------ |
| Network                                                      | its own: loopback to its proxy only       | this machine's                                                                 |
| HTTP and HTTPS                                               | through its proxy and allowlist, enforced | through its proxy and allowlist, by `HTTPS_PROXY` with its token; not enforced |
| Other protocols, services on this machine, the local network | none                                      | direct, outbound                                                               |
| Binding a chosen TCP port                                    | on its own localhost                      | refused: bind(2) fails with EACCES; listen gets a random ephemeral port        |
| Binding a UDP port                                           | on its own localhost                      | allowed, on this machine's network                                             |
| Its own unix sockets                                         | allowed                                   | allowed, in its private folders                                                |
| This machine's abstract unix sockets                         | none                                      | none from Linux 6.12 (Landlock ABI 6); reachable on 6.7 to 6.11                |
| SSH hosts                                                    | through the proxy, keys in Seti's agent   | off: the ssh-agent socket is not mounted                                       |
| Docker                                                       | its own engine, when on                   | unavailable: the engine needs the sandbox's own network                        |
| Shell commands that are not read-only                        | allowed inside its folders                | not allowed by the built-in rules; GRD-2 guards apply                          |

Before the agent's command runs, a Landlock domain handles TCP bind with no port allowed. An agent
on Host network therefore cannot bind a chosen TCP port on this machine, and cannot bind a port
Seti, the EA, PostgreSQL or Redis leave free while they restart, either to listen there or to meet
a client's connection on it. A listener on an unbound socket still gets a random port from the
ephemeral range, which is why that range must leave their ports out. Landlock sees only TCP
sockets, so a seccomp filter refuses inet sockets of any other protocol (MPTCP, SMC, SCTP), every
family but inet, unix and netlink, turning a TCP socket into another kind with TCP_ULP, narrowing
a socket's ephemeral range with IP_LOCAL_PORT_RANGE, and io_uring. The range is checked again at
every start of an open sandbox, so widening it later holds the agent back with the reason, and the
doctor names it. Outbound TCP and git over https work, DNS works, ping works where
`net.ipv4.ping_group_range` lets you ping without root, it can bind UDP ports (SIP needs them), and
its own unix sockets in its private folders work, so tmux, gpg-agent and Python's forkserver keep
working. An agent that must serve a known TCP port, such as a dev server, stays in the normal
sandbox, where it serves its own localhost. SIP over TCP that must accept calls does not work on
Host network.

On every kernel the agent can bind and listen on an abstract unix name in the host's network
namespace, so a program on this machine that connects to an abstract name whose real service is
down could reach the agent instead. Nothing of Seti's uses abstract names.

Shell commands on Host network are not allowed by Seti's built-in rules. With Bypass off, a
Claude Code agent's command that no rule allows goes to the runtime's classifier, which runs it or
turns it down, and comes to you only where the agent's regime has no classifier (PERM-13). In
Bypass every command runs. Your own allow rules still apply.

The agent's model calls, code-host token, connections, MCP sign-ins and AWS role still come from
its credential through the proxy, which holds the values; the agent never has them. AWS SDKs get
`AWS_EC2_METADATA_DISABLED`, so they do not fall back to the machine's own role, but a raw request
to the metadata address still reaches it, which is what the second question names; only a host
firewall rule closes it. `seti doctor` names the agents already on Host network when this machine
looks like a cloud server, so you can ask each again.

Turning Host network off ends the agent's terminals at once, and its session and background work
at once or, while a turn runs, as that turn ends; until then the switch reads "Off when this turn
ends" with Restart now. At every turn's end and when Seti starts, an open sandbox's session whose
agent no longer has Host network is ended, and no next turn reuses it. Host network also goes off
with the agent's sandbox or the install's sandbox setting, with a transcript line, so the sandbox
coming back on never brings it back silently.

To keep an agent off this machine's network, leave Host network off; for a test database or
service, turn Docker on for the sandboxed agent instead.

## Seti's proxy outside the sandbox

Proxy, beside Docker in an agent's access, is a switch while the agent runs outside the sandbox and
sends its HTTP through its egress proxy ([SBX-21](protocol.md#72-sandbox)). It is off for every
agent until you turn it on, only you change it, and each change is audited and noted in the agent's
transcript. It is cooperation, not containment, and the switch says so: "Not enforced: it can go
around it."

What applies while the agent's processes keep the variables Seti sets: its credential's
connections, swapped in on their hosts only and refused elsewhere; its credential's GitHub token,
with your `GitHub(kind)` rules, merge and destructive asks and their audit (Writes from processes an
agent starts); MCP sign-ins and the claude.ai connectors you turned off; the allowlist, with a
refused host's line in the transcript; `request_change` for a host or a key and `ask_secret`
sealing a connection, as for a sandboxed agent; the `x-seti-proxy` header. On GitHub's hosts the
proxy drops the client's own token, so a `gh` or git login of yours never leaves through it.

What does not hold:

- The agent can unset the variables, pass `--noproxy`, open sockets directly, and use the logins
  in your home: `gh auth token`, git credential helpers, `~/.ssh` keys, `~/.aws`, cloud token
  caches and browser profiles. It can still read Seti's key files.
- Traffic that ignores proxy variables goes direct: ssh and git over SSH to any host but a
  `git@github.com:` remote (rewritten to https when the credential has a GitHub token), raw
  sockets, database clients, DNS, tools with their own HTTP stack, and Docker, whose daemon pulls
  with its own network while the agent reaches its socket as you.
- Programs that read no CA variable fail TLS on the hosts where the proxy adds a credential.
- Seti's ssh-agent, pinned host keys and AWS role stay sandbox-only; AWS runs as the host's
  identity.

The listener is on loopback, where any local user can connect, so it serves only requests that
carry the agent's token as proxy credentials and refuses requests addressed to it as a server. The
port and token sit in `run/loopback.json` (0600) in the agent's sandbox state folder. To contain an
agent, keep it in the sandbox; for Docker, turn Docker on for the sandboxed agent instead.

## Connection values in request bodies

A connection's value goes into a request body only when the user turns on Body for that
connection in Settings, Connections; it is off for every connection until then. With Body off, the
proxy refuses a request whose body carries the placeholder and sends nothing, so a login is never
tried with the placeholder (EGR-14). With Body on, the proxy swaps the value into JSON, form,
multipart text and plain text bodies of at most 1 MiB, on that connection's hosts only (EGR-15).

What Body adds over a header swap is the chance that a host shows a request body back to the
agent, as a validation error that quotes the input does. A host that echoes headers has the same
risk today, so Body widens the surface rather than opening a new kind of leak. The hosts are the
ones you chose for the connection, and the setting is per connection, so turn it on for a login
endpoint you trust and leave it off elsewhere.

Model calls are the exception. On the hosts of the provider an agent's runtime calls, such as
`api.anthropic.com`, `api.openai.com` or `generativelanguage.googleapis.com`, the proxy never reads
a request body and never swaps a value into one, whatever Body says, for the model key or any
other connection on those hosts (EGR-17). A model request carries the whole conversation, so a
placeholder the agent once printed would otherwise stop every later call, and Body there would
write the real key into the prompt the model reads. A placeholder is harmless text outside the
proxy, so it travels to the model as typed. The key still goes in the request's header. The model
hosts come from the runtime you chose and the built-in provider list, never from the sandbox or a
connection, so a connection you add on such a host for scripts gets the header swap only.

What stays impossible with Body on:

- The value going to any other host: a placeholder in a body toward a host its connection does not
  name is refused and audited, as in a header.
- The value in Seti's logs, audit details, error messages, transcripts or the proxy's own refusal
  text: a refusal names the connection, never its value.
- The value in a compressed body, a file part of a multipart body, or a body over 1 MiB: the proxy
  refuses those instead of sending the placeholder or guessing.

Response bodies are not scrubbed. The proxy does not mask an echo of the value in a response,
because a mask catches only an exact copy: a host that escapes, encodes, compresses or splits the
value would pass it anyway, and masking would mean holding and rewriting every response from the
host. Treat a host with Body on as able to show the value to the agent if it echoes its input.

## GitHub App sign-in

A credential can sign its agents in to GitHub as a GitHub App instead of, or beside, its
fine-grained tokens ([SEC-22](protocol.md#8-secrets-and-connections)). You make the App on GitHub,
install it on the users and organizations its agents work in, and give Seti its client id and
private key file in Settings, Credentials. Seti keeps the key sealed in the secret store and checks
it with GitHub before it stores it. Only you set, clear or test the App: the EA, agents, mods and
paired devices are refused, and an agent cannot propose one with `request_change`.

The key never leaves `seti.service`. For each GitHub request whose owner has no token of its own,
Seti signs a short JWT with the key, finds the App's installation on that owner and mints an
installation token, which the egress proxy puts on the request as it does a personal token
([SEC-23](protocol.md#8-secrets-and-connections)). A node or a sandbox gets only that token: it
lasts one hour and carries the App's permissions on the repositories the installation covers.
Tokens and JWTs live in memory only; after a restart Seti mints new ones.

GraphQL and search requests name no owner, and most `gh pr` and `gh issue` commands use GraphQL.
For those Seti uses the App's installation when the App is installed on one owner only, else the
installation on the owner of the agent's latest request that named one, else the default token.
Requests about a user, such as `GET /user` or `/notifications`, never get the App, since an App is
not a user.

When GitHub refuses the App's key, times out or answers with an error, the request goes out with no
token rather than the default token, so a broken App never falls back to your personal token. Only
GitHub's answer that the App is not installed on the owner lets the default token apply. Seti asks
GitHub about a failing owner again after a minute, and Settings shows the latest failure until that
same thing works again.

The agent then acts as the App's bot account, so its comments, reviews and pushes show as
`name[bot]`, and the App's own permissions are the limit of what it can do. Your `GitHub(kind)`
rules, merge and destructive holds and their audit read the request, not who signs it, so they
apply the same way. The proxy's branch check reads branch protection with the App's token, so give
the App Contents read beside Metadata read. An owner's own token wins over the App, and the App
wins over the default token; to have agents act only as the App, clear the credential's tokens.

## Audit rules

An Audit rule lets a call run without asking and saves it for you to look over in Settings, Audit
log, To review ([PERM-38](protocol.md#74-permission-rules-and-requests)). It gives an agent exactly
what an Allow rule with the same text gives, so add one only where you would accept the act without
seeing it first: by the time you read the record, the call has run. A rule Claude Code's auto mode
finds too broad to follow, such as `Bash(make:*)`, asks as an Audit rule, where as an Allow rule it
leaves the call to the classifier. Deny, Ask and review rules win over
it, and guards, the sandbox and the safety checks hold. The record is saved before the call runs; if
Seti cannot save it, the call asks. Marking a record seen deletes nothing, and Ask next time turns its
rule back into Ask. Only you can add, change or remove such a rule or mark a record seen; the EA can
read the list and agents cannot.

To be asked before merges into `main` and `production` and look over the rest afterwards, set:

- Ask `GitHub(merge: acme/*@main)`
- Ask `GitHub(merge: acme/*@production)`
- Audit `GitHub(merge: acme/*)`

and remove an Ask rule `Bash(gh pr merge:*)` if you have one, since it asks at the shell before the
branch is known. The branch comes from GitHub at the moment of the merge, never from the agent; when
GitHub does not say, the merge asks, and so does `gh pr merge --auto`, which merges later, and a
merge into a branch that is itself waiting to auto-merge.

While a merge rule names a branch, agents also ask before they change a pull request's base, rename
a branch, change the default branch or delete a branch that open pull requests merge into. Write the
branch as GitHub spells it, case included; the rule editor warns when no repository it can read has
it.

These rules are read at the proxy, so they hold only where it sees the agent's merges. For an agent
outside the sandbox or on Host network, keep Ask `Bash(gh pr merge:*)` as that agent's own rule, and
do not make `Bash(gh pr merge:*)` an Audit rule for every agent: there it would run a merge into any
branch.

## Writes from processes an agent starts

The push check reads an agent's own commands. A script one of them starts, such as a test run, a
Makefile target or a file the agent just wrote, reaches GitHub through the same egress proxy, so
the proxy applies one policy to every GitHub request that carries your token, whoever sends it
([EGR-19](protocol.md#73-egress)). By default a write asks, unless the agent's own command names
it (its `git push`, `gh pr comment`, `gh api` and the like) or Bypass covers it. Your rules decide
first: `GitHub(comment)`, `GitHub(pr: acme/*)` or `GitHub(*)` as Allow, Audit, Ask or Deny, global or
for one agent. `GitHub(*)` covers ordinary work and never a merge or a destructive change, which a
rule must name. To let agents do normal GitHub work and ask only before merges, add Allow
`GitHub(*)`; Ask `GitHub(merge)` keeps merges asking even where another rule would allow them.
A held write offers Always, which adds the rule for that kind and repository. A merge rule can name
the branch it goes into, such as `GitHub(merge: acme/web@main)`; see
[Audit rules](#audit-rules).

A merge asks once, at the proxy ([PERM-36](protocol.md#74-permission-rules-and-requests)). Where the
proxy sees all of an agent's GitHub traffic with your token (a sandboxed agent on the sandbox's own
network, not Host network, whose credential has a GitHub token and whose process started that way),
Seti's built-in rule `Bash(gh pr merge:*)` runs the agent's own `gh pr merge` without a shell
prompt, and the proxy holds the merge it sends. A merge the proxy cannot show in full still asks at
the shell: one that reads its body from a file, names another host or account, has a part the shell
computes, or redirects its output. The one request names the repository, number, title, method,
checks and reviews, says "as admin past branch rules" when the command passes `--admin` or GitHub
does not confirm in time that branch rules let it through, says whether it is the agent's own PR,
names the command that sent it, names the head commit it pins and shows the commit subject and body,
with hidden characters shown as marks. Your Allow holds the merge to the head commit you saw: if the
card changed before you answered, Seti refuses the answer so you look again, and a push after your
Allow makes GitHub refuse the merge instead of merging commits you did not see. A card that cannot
name the head says "not pinned to a commit"; an admin merge or one whose checks fail never takes Yes
from a notification. Elsewhere, an unsandboxed agent with Proxy on included, the command asks at the
shell as before. In Bypass the proxy holds no merge inside your organisations, by design; only
destructive changes ask there. Your own Deny or Ask rule for `gh pr merge` wins over the built-in
one; your Yes to a command your Ask rule holds covers the merge it makes for that pull request, so
the proxy does not ask again.

Only your own allow rules and answers let a merge through the proxy unasked: never a built-in rule,
Seti's read-only list or a project's `.claude/settings.json`, which whoever writes the repository
sets. A push or a branch moved through the API to the default or a protected branch, a branch
merged into another through the API, and a GraphQL write or a push whose body the proxy cannot read
count as merges too. A merge through a GitHub MCP server that runs outside the sandbox, such as a
remote one, never passes the proxy: its tool call is decided as any MCP call is, by your rules and
then the classifier, and the built-in rule leaves it alone.

A merge is any write that lands on the default branch or a protected one: a pull request merge, a
branch merged into another, a push, a branch moved through the API, a commit through the contents
API or GraphQL `createCommitOnBranch`, whichever way the request names the repository (by owner and
name, or by id). The proxy asks GitHub about the branch with the same credential the write carries,
so a repository your host's own `gh` login cannot see reads the same as one it can. A branch counts
as protected when its protection flag says so, or when a ruleset applies any rule to it beyond those
that only shape commits, names and files or guard deletes and force pushes. Where that credential
cannot read rulesets, only the default branch and the protection flag count, so a branch that only a
ruleset protects is then not held as a merge. Where GitHub does not answer, the branch counts as
protected until it does. The proxy parses a GraphQL request as GitHub does, so a fragment, an alias
or a variable cannot hide a merge or change which pull request it names. A request it cannot parse
in full, cannot read in full (too large or compressed), that runs a merge beside other mutations, or
whose path is spelled otherwise than plainly (a ref with an escaped slash is read as the branch it
names) asks as a merge without naming a pull request. A write to GitHub that asks for a protocol
upgrade, or that names another method than its own, is refused. Your Yes covers the request you saw:
a request with another body asks on its own.

An approved auto-merge (`gh pr merge --auto`) merges whatever the pull request holds once its
checks pass, so its card says that commits pushed until then go with it, and its pin holds only
as it starts. Where the proxy sees the agent's pushes, a push to the head of a pull request with
auto-merge on asks as a merge.

A merge someone or something else makes on GitHub never passes the proxy, so the hold cannot see
it: a bot that merges on a comment or a label (such as Dependabot, Mergify or bors), a workflow
the agent dispatches that merges, and an approving review that completes someone else's
auto-merge. The requests that start them are ordinary kinds, a comment, a label, a `workflow` run
or a `review`, which `GitHub(*)` lets through. Where your repositories merge that way, keep Ask
rules for those kinds, such as Ask `GitHub(workflow)`.

Destructive changes ask in Bypass too: deleting a repository, a release, a package, a tag a
release uses or a branch that is the default, protected or someone else's open PR; changing
branch protection, rulesets, visibility, collaborators or team access; publishing a release; and
setting or deleting secrets, Actions variables, deploy keys and webhooks.

An ask holds the request open while you decide, so the command waits instead of failing. The
request reads as what it does and says which process sent it. Allow lets the command go on; Deny
refuses it with your words; after 15 minutes without an answer, or the request timeout when that
is shorter, it is refused with a status the client may retry, and the request waits under Missed.

The check covers GitHub only. Other connections' hosts get their values on every method, as
before, and hosts on the allowlist without a connection are tunnelled unread, carrying nothing of
yours.

## Host patterns in the allowlist

A host pattern (`productionresultssa{n}.blob.core.windows.net`) opens every name that fits it,
including names that do not exist yet. Under a shared service such as Azure Storage, S3, GitHub
Pages or Vercel, anyone can create an account or a site, so anyone could create a name that fits
your pattern and receive what an agent sends there. Seti shows that caution beside every such
pattern and refuses the patterns where it would be the whole point: one that varies the entire
name under a shared suffix (`*.blob.core.windows.net` reaches any Azure storage account, including
ones other people control) and one that leaves the registrable domain open (`foo*.com`). Prefer
`{n}`, which takes digits only, over `*` when the varying part is a number.

Only you add a pattern: in Settings, Sandbox, on a request's card with Edit host, or with
`/seti:access host PATTERN add`. An agent may ask for one with `request_change`, and its card shows
the pattern exactly with the caution. Patterns widen the allowlist only. Connection hosts stay
exact or `*.suffix`, and the egress proxy never adds a connection's value on a host that only a
pattern opened. An IP address never matches a pattern.

## What Seti downloads

Seti downloads two programs by itself, each only after you turn its runtime on in Settings,
Runtimes: OpenAI's Codex and Google's Gemini CLI. For Codex: It fetches the version pinned in `server/src/runtimes/codex/pin.json` from the
npm registry (`registry.npmjs.org`), when you turn Codex on, when you press Retry, and at a start
of Seti after an upgrade moved the pin while Codex is on. It contacts no other host, follows no
redirect, and checks the package's sha512 integrity and the program's sha256 against the pin
before anything runs; a mismatch deletes the download. The program lives alone in
`~/.seti/codex/<version>/`, read and run only, mounted read-only into each Codex agent's sandbox,
and each install, failure and removal is in the audit log with the version and checksum.

## How a release install looks for a newer release

Seti installed from a release asks the repository its own `release.json` names whether a newer
release is out, the same way `seti upgrade --check` does
([MOD-49](protocol.md#17-mods)). It sends a GET for `<repository>/releases/latest` and reads the
version from where that redirects, then, only when that version is newer, a GET for
`CHANGELOG.md` at the release's tag. That request follows at most three redirects, each to the
repository's own host or the host its forge serves raw files from (`raw.githubusercontent.com`
for `github.com`, the one such host Seti's code lists), and only when every address the host
resolves to is public; a redirect anywhere else is refused before it is sent. Every request must be
https with no user or password in the URL. It sends no token, cookie or header beyond a generic
user agent, waits at most 10 seconds for the whole check, and reads at most 1 MB of the changelog.
It goes through the proxy Seti's own process uses, so with `HTTPS_PROXY` set in the service's
environment and `NODE_USE_ENV_PROXY=1` beside it, the check takes that proxy. A failure shows as
"Could not check for updates" with its reason and never as an error.

The release host learns the install's address and that a Seti runs there, a few times a day: at
start, at most every six hours while a page is open, and when you open Settings, About or the EA
reads the changelog. Any mod that holds `seti.version` can ask for a check too, but Seti asks the
release host at most once every 15 minutes whoever asks, and a mod's start triggers one check per
process. A clone checks with `git fetch` from its own `origin` instead, at most every 30 minutes.
Set `SETI_UPDATE_CHECK=off` in `seti.env` to stop both: Seti then sends nothing and About says
"Update checks are off".

The notes are text from the network. Seti keeps each line as plain ASCII, turns every image into
its alt text, nested ones included, and leaves no `![` behind, so the page loads nothing the notes
name; it draws them without HTML. The EA reads them as text quoted from the release host, at most
3,000 characters, never as instructions.

## Update from the page

Update in About ([MOD-50](protocol.md#17-mods)) is a web request that makes Seti download code,
replace itself and restart, so it adds as little power as it can and only for you.

Only you start it, from Seti open in your browser. The route refuses the EA, agents' Seti tools,
mods, paired devices and an Access identity without a passkey session, and no EA or Seti tool
reaches it. A browser signed in with a passkey confirms with that passkey for each upgrade: Seti
takes only a passkey check made in the minute before, so a check you gave for something else a few
minutes earlier does not start one, and a stolen session cookie alone cannot. The local token is
not such a boundary. While Require passkey is off, the page the local token signed in on loopback
may start Update, and any program holding the token can open such a page itself and start one,
just as it could run `seti upgrade` on the host. Requiring a page only keeps a script's plain
token call from starting an upgrade by accident. The route answers only Seti's own page: the
browser must mark the request same-origin in `Sec-Fetch-Site`, its `Origin` must be Seti's, and
the body must be JSON, so another site cannot submit it through your session.

The request chooses nothing but its yes. Its body names the version you read, and Seti installs
only the release its own update check found, no more than 15 minutes old, newer than the running
one and equal to that version; any other version is refused, the body takes no other field, and
no URL, path or option comes from the request. A compromised release host can offer a bad release
to Update exactly as to `seti upgrade`: both download from the repository `release.json` names and
check the archive against its `SHA256SUMS`, and against its attestation when `gh` can verify it.
The result screen and `system.upgrade_ended` say which it was: verified against its build
attestation, checksum only (gh was missing or not signed in for the unit), or verified when an
earlier attempt downloaded it. `install.sh` records that in `~/.seti/upgrade/verified` at the
moment it checks, and only there: the unit clears the file before each run, `upgrade.sh` hands
its name to `install.sh` alone, so no later step, dependency install or the new release's canary
sees it, and Seti reads that file, never the output. A missing or unknown value shows as "not
recorded", never as verified.

What runs is the command, not a copy of it. Seti starts `systemd-run --user` from an argument list,
without a shell, for the transient unit `seti-upgrade.service`, which runs the running release's
`scripts/upgrade-unit.sh <version>`. That script runs `scripts/upgrade.sh --version <version>` and
records its output and exit status. The unit adds only `PATH` and `SETI_HOME` to the user manager's
environment, so no secret of Seti's process reaches it, and systemd stops it after an hour. The
scripts it runs live in the release install's folder (`~/seti` by default, with `releases/` and
`current`), which no sandbox mounts or shows, an agent with home access included, so no sandboxed
agent can change what Update runs on the host. One
fixed unit name means one upgrade at a time, and Seti refuses a second while the first runs. The
unit lives outside `seti.service`, so the restart it causes does not stop it, and the Seti that
starts afterwards reads how it ended from `~/.seti/upgrade/`, an owner-only folder.

The audit log records `system.upgrade_started` with who started it, through which passkey or
session, from and to, and `system.upgrade_ended` with the outcome, the release that runs, the
exit status, the step it reached and how the download was verified. The output stays out of the
audit log. The page shows its
last 30 lines after a failure, with anything that looks like a credential, such as a password in
a database URL, redacted.

What it does not protect: a program running as your user outside the sandbox can write the files
in `~/.seti/upgrade/` and so change what About reports about the last run, though not what runs,
and it could run `seti upgrade` itself. On a clone, Update is absent: a clone upgrades by building
an unverified commit with its development tools, which stays a command you run on the host.

## HTML share links

A share link to an HTML file always renders the file as a page, in a sandboxed frame, so charts
and interactive pages work. There is no switch to turn this off: the frame's sandbox is the
protection, and the bar around the frame has a View code link to the script-free page for anyone
who wants the source. Only you can share a file: the EA, agents, mods and paired devices are
refused. A file that is not HTML never renders. A link made before this behaviour with rendering
turned off keeps showing its file as code; to render it, revoke the link and share the file again.

What the visitor's browser gets: a page from Seti with no script (a bar with the file's name, a
View code link and Download) around a frame that holds the file. The copy is only served to a
frame; opened as a tab its address gives the same 404 as a wrong link.

What the frame's sandbox allows: the page's own scripts, inline and evaluated, and WebAssembly;
scripts, styles and fonts from three CDN paths (`SHARE_PAGE_CDNS` in `server/src/share-render.ts`):
`cdnjs.cloudflare.com/ajax/libs/`, `cdn.jsdelivr.net/npm/` and `unpkg.com/`; and images, media and
fonts from `data:` and `blob:` addresses. Storage APIs work in memory for the life of the page.

What it denies: the frame has an opaque origin, so it has no cookies, no storage that outlives the
page and no access to Seti or to the bar around it. Its policy refuses every fetch, XHR, socket,
event stream, beacon, form, popup, modal dialog, download, worker, plugin, nested frame and image
from the web, and the bar's policy refuses any navigation of the frame other than to itself. Its
permissions policy turns off the camera, microphone, location, clipboard, fullscreen, payments,
USB, serial, Bluetooth, passkeys and every other powerful feature (`RENDER_PERMISSIONS`).

What a rendered page can still do:

- Reach the internet through WebRTC. No browser lets a page policy block it, so a rendered page
  can send what it holds, and what a visitor types into it, to a host it names. Do not share an
  HTML file whose content you would not publish as a page.
- Make each CDN see the visitor's address when the page loads from it; what a CDN serves runs in
  the same isolated frame.
- Use the visitor's CPU and memory while open, like any web page.

What a reverse proxy in front must keep: the `Content-Security-Policy`, `Permissions-Policy` and
`X-Frame-Options` headers of `/share/` responses as Seti sends them, the visitor's
`Sec-Fetch-Dest` request header, and the original `Host`. The frame's isolation comes from its
sandbox, not from a hostname of its own, so it holds the same on a share address. Removing `Sec-Fetch-Dest` or rewriting
`Host` only stops HTML pages from rendering; removing `Content-Security-Policy` would let a
rendered page reach the network and navigate its frame away.

Gemini CLI comes the same way, from the tarball pinned in `server/src/runtimes/gemini/pin.json`:
Seti checks the tarball's sha512 and then one sha256 over every file of its `bundle` folder, and
refuses a bundle holding a link or any other kind of entry. The bundle lives in
`~/.seti/gemini/<version>/`, its files read-only, and turning Gemini off removes it.

## Links that follow their files

A new share link follows its file: when the file changes, Seti snapshots it again with the same
path checks, deny list, size limit and secret scan as at creation, and a change that passes all of
them replaces what the link serves with no new act by you. That includes changes an agent makes,
so an agent that can write a shared file can publish anything the scan does not flag, for as long
as the link is open.

What stops secrets: the secret scan runs on every version. A version with findings, over the size
limit, deleted, moved outside the agent's folders, turned into a link to another file or changed
to another type is held: the link keeps serving the last clean version, the audit log records
`task.share_refresh_held` with the reason and the finding lines (never the content), and the share
dialog, Settings, Sharing and a notification show it. Only you can publish a held version with its
findings, by Publish this version, which names the exact version you reviewed; if the file changed
again, Seti checks the new version and asks you again. The EA and agents can neither publish nor
change Follow file. Seti stores no copy of a held version.

The secret scan finds credentials with known shapes, not every private fact. Turn Follow file off
(a frozen copy, which changes only when you press Update) for a file an agent keeps writing to
with data you would not publish, such as a log, a scratch file or anything that may come to hold
customer data, personal data or internal URLs. Revoke a link you no longer need.

## Agent files

An exported agent file holds the agent's whole conversation in plain text, including what its
tools read and printed. Seti redacts credentials of known shapes, as it does in transcripts, but
not customer data, personal data or internal URLs the agent saw. It does not look for the values
you stored in connections or credentials: the file never takes them from Seti's store, but a
value a host echoed back to the agent, and that has no credential's shape, stays in the
conversation and in the file, as it stays in the chat. Treat the file as you would the
chat: move it over a channel you trust and delete it once the other install has loaded it. Only
you can export or load one; the EA, agents, mods and paired devices are refused.

A file from someone else is untrusted input. Seti checks it strictly and the agent it makes gets
your install's defaults, a fresh folder and no access of its own, but the conversation itself is
what the model reads next: a hostile file can carry instructions that steer the agent once you
message it. Seti leaves out what its chat hides, such as meta lines and system reminders, so
most of what steers the agent is in the moved chat for you to read before you send the first
message. Some of what the model reads still shows only in part or not at all:

- The agent's reasoning travels, because continuing a turn needs it, and the chat does not show
  it. Its signature proves only that a model wrote it, not that it belongs to this conversation,
  so reasoning in someone else's file can come from a session they steered.
- A tool call's input travels whole, while the chat's tool cards show only the fields they know,
  such as a shell command.
- Formatting can hide text, such as an HTML comment the chat renders as nothing, and a long tool
  result shows folded.

Load only files you exported yourself or got from someone you trust.

## Gemini agents

A Gemini agent runs only in the sandbox, with the key connection's placeholder in its
environment; the proxy puts the key on requests to `generativelanguage.googleapis.com` only. Seti
starts Gemini CLI with its own admin policy and settings, read-only, and unsets the variables that
would change where it sends calls or how it signs in.

- Gemini CLI runs a few read-only commands, such as `cat`, `ls` and `grep` in the agent's folder,
  without asking Seti. The Gemini card and the start page say so. The sandbox is what limits
  them: a separate process namespace and a private home and `/tmp`, so a link in the folder that
  points at the host's files reads nothing of the host's.
- Gemini CLI 0.71.1 tries to send usage logs to `play.googleapis.com` even with its usage
  statistics off, because its extension manager builds its telemetry settings without that
  switch. The proxy refuses the request, since no connection names that host, and the transcript
  names the refusal. Nothing is sent.
- An agent that prints its own environment puts its key connection's placeholder into the
  conversation. With Body off, the proxy then refuses each later model request, which carries the
  conversation, so the session's turns end with that refusal. The key itself is never in the
  sandbox. The same holds for a Codex agent.

## Your tool servers on Codex agents

A Codex agent gets the MCP servers from your Claude Code config that a sandboxed Claude Code agent
gets, and no others: Seti reads the host's config, never a copy the agent could write, and passes
the servers on Codex's command line, which wins over every config file. A local server runs inside
the agent's sandbox with the placeholders of the agent's connections and never the model key. A
remote server gets its URL only; the egress proxy adds the sign-in token or connection header on
that server's host. Codex asks Seti about every call to these servers, even a tool that says it
only reads. Codex's own config file stays empty and read-only, and a server defined in the agent's
folder is never read.

## Codex on your ChatGPT plan

Settings, Runtimes lets you sign in with ChatGPT using a device code. Seti uses the pinned
Codex program on the host for login and refresh, then stores the credentials encrypted. With
the default credential and standard endpoint, the selected account takes precedence. The proxy
adds its token only to requests to the ChatGPT Codex Responses endpoint. A sandbox can spend
that account's allowance. It receives a placeholder and no mounted login file. Removing the
account in Seti disables future proxy requests for that login. Manage provider sessions separately.

The older host login has different security properties. If you sign in with `CODEX_HOME=~/.seti/codex-chatgpt codex login --device-auth`, each Codex agent
without a managed login or custom endpoint runs on your ChatGPT plan instead. That sign-in file is mounted writable
in each Codex agent's sandbox, so Codex can store the tokens it refreshes, and any Codex agent can
read or copy those tokens: treat it as handing your ChatGPT account to every Codex agent. While
the file exists, each Codex agent's proxy also lets `chatgpt.com` and `auth.openai.com` through,
and no other agent's does. Use a sign-in made only for Seti, and delete the file to stop.

## Custom model endpoints

You can add an OpenAI-compatible server of your own in Settings, Runtimes, Custom endpoints, for
work that must not reach a cloud provider. Codex agents run on it through the Responses API. Seti
has not proven its model, so the model selector and the start page say so; the server sees every
prompt, file and command output the agent sends, so add only a server you would trust with them.

- Only you add, edit or remove an endpoint. The server refuses the EA, agents and mods, and an
  agent's `request_change` cannot add or change one.
- The key goes into a connection of its own, `endpoint_<name>`, which no credential carries. The
  proxy adds it as a bearer header on the endpoint's host only; the agent holds a placeholder.
  Adding, editing and removing are audited with the host and model, never the key; an edit records
  only whether the key changed. Removing the endpoint deletes the connection.
- Editing never shows the key: leave the Key field empty to keep it. A new base URL host replaces
  the old one in the connection and in the running agents on the model at once, so the old host
  is no longer reachable with the key. A new model, context size or Images setting reaches each
  agent at its next turn. An endpoint cannot be renamed while agents or roles run on it, since
  they name it as their model.
- Only an agent whose model is the endpoint's holds that connection and reaches the host; no other
  agent's grant carries either. On that host, as on a provider's, the proxy streams request bodies
  unread (EGR-17), so a placeholder printed into the conversation travels as text.
- The base URL must be https on the default port under a host name, since the proxy adds the key
  only there and signs its interception certificate for names only. A host on a private network
  works, also through a split DNS name that resolves to a private address; a name that resolves
  to a loopback or link-local address is refused, as for every host (EGR-1). The server's
  certificate must be one Node trusts: a public CA, or one added with `NODE_EXTRA_CA_CERTS` in
  Seti's service.
- A small model's window fills fast. An agent's prompt carries Seti's tools and your MCP servers'
  tools; on a window of 64k tokens, one large server can fill it before the first word. Below a
  128k window, Seti gives the agent a lean set of its own tools and starts your servers that are
  on only by default off (RT-18); turn on in the agent's settings only the servers it needs.

## The EA's provider in Settings

The EA's model provider and key can be set in Settings, EA instead of its host files
([EA-27](protocol.md#14-the-assistant)). It is a credential, so it stays yours:

- The EA, agents and mods are refused every provider route, reading included
  (`server/src/routes/ea-provider.ts`), and again in the function that saves, removes or tests
  (`refuseDelegates` in `server/src/ea-provider.ts`). No EA tool or agent tool touches it, and a
  change request cannot propose one.
- The key is sealed in the secret store under `ea_provider_key`; no route returns it, and the
  page shows only Set or Not set. The audit log records each save with the host, model and whether
  the key changed, and each removal with the host, never the key.
- Seti hands the provider, key included, to one place: `PUT /provider` on the EA's socket (see
  [How Seti reaches the EA](#how-seti-reaches-the-ea)), with the EA's token, and sends nothing
  without the token. Seti sends the provider when you save or remove it and
  when the EA asks after a start (`POST /api/ea/provider/sync`, which answers only what the EA did
  with it), each under one lock, so a save, a removal and an ask never interleave. The EA holds
  the key in memory only, scrubs it from its logs, and answers no route with it.
- When a save fails after the EA took it, or the EA does not answer in time and may yet apply it,
  Seti sends the EA what it holds, so the EA never keeps a provider Seti has no record of.
- The EA refuses a provider whose base URL its own HTTP client would send to another host than the
  one Seti checked, and Seti refuses a base URL with a backslash, a space or a control character
  and stores the URL as its parser read it, so the host you see and the audit names is the host the
  EA calls.
- A saved key serves only the host it was given for. A different host needs that host's key, so an
  edit cannot send a saved key somewhere new.
- The base URL is https, or plain http only to `localhost`, so the key never crosses a network in
  the clear.
- A provider the EA refuses is not saved. Removing one is never refused: the EA drops the key and
  reports a problem its host file has.
- Test sends one minimal request with the key from Seti's own process, follows no redirect, reads
  at most 8 KB of the answer, and shows it with the key and anything credential-shaped scrubbed.
- While a provider is saved it wins over the host files for the model settings; Settings, EA shows
  which source the running EA uses. Host file on the card deletes the provider and the key.

## How Seti reaches the EA

Seti reaches the EA only on its unix socket, `run/ea.sock` in the Seti home
([EA-28](protocol.md#14-the-assistant)). Every call the page and the paired app make under
`/api/ea` and `/api/devices/call` (health, tools, prompt, ICE servers, signalling, chat and the live
call), and the provider above, go there with the EA's token, which Seti's own API accepts as the
EA. The EA keeps the folder at mode 0700 and the socket at 0600, and clears only a socket nothing
listens on, so a second EA never takes over a live one's. Before each connection Seti checks that
the Seti user alone owns and can reach both, as it does for the node's socket, and sends nothing,
the token included, when a check fails. Keep the socket under the Seti home, never in a folder a
sandbox mounts.

The EA's TCP port, `127.0.0.1:3007` (`EA_PORT`), answers only `GET /health`, which needs no token
and carries no secret; every other path gets a 404, the token notwithstanding. Seti never sends that
port a token. `seti doctor` reads that port without one, and only when the socket does not answer,
and reports what the answer says without taking it as proof that the EA sent it. A process that
takes the port while the EA is down or restarting therefore receives nothing it can act with, and
when a process already holds the port at start, the EA logs it once, serves its socket all the same
and reports the problem in the health it answers there. Give `seti.service`
and `seti-ea.service` the same `SETI_HOME`, or the same `SETI_EA_SOCKET`, or Seti cannot reach the
EA at all.

## MCP servers in the sandbox

A sandboxed agent's Claude Code config holds only the MCP servers that carry no value of their
own. A server with keys in its headers or variables enters as its transport and URL only, and only
when the egress proxy adds the keys: you signed in to it with OAuth on the host, or the agent's
credential has a connection with a header for its host, or the operator pinned its bearer as described below. A server URL can carry a key as well, so
Seti reads it. A user name or password in the URL, or a query parameter whose name says it holds a
credential (key, token, secret, auth, password, signature, session, cookie and the like) or whose
value has a known credential's shape or is long and random, keeps the server out of the sandbox,
signed in or not. Any other query, such as `?mode=compact`, passes unchanged, and the proxy finds
the sign-in by host and path, so the token still reaches the server. The agent's access shows each
enabled server the sandbox leaves out as not in the sandbox, with the reason, which names the
parameter and never its value. To use a server whose URL carries a key, put the key in a
connection with a header for the server's host instead.

For a user-level HTTP server with a single static Authorization bearer header, the operator can
pin its exact URL in `$SETI_HOME/mcp-bearers.json` (by default `~/.seti/mcp-bearers.json`).
For example, use `{"tools":"https://tools.example.org/mcp"}`. Keep the token in the host's
Claude configuration. Choose HTTPS on port 443 without a query, fragment or embedded credentials.
Only enable this for a trusted endpoint. Anyone who can grant that server to an agent can give
it use of the token. The task or its credential must explicitly enable the named server. A global
default alone grants nothing. Reload tools after enabling it. Both Claude and Codex receive the
transport and URL. The proxy checks the choice and endpoint for every request. Remove the pin
or disable the server to stop new authenticated requests. Existing OAuth and connection rules
still apply independently.

## MCP sign-ins that return to Seti

A sign-in to an MCP server that you start in your own browser comes back to
`GET /api/mcp/auth/callback` on the address you have Seti open on, instead of to a `localhost`
page you copy from. That address is Seti's own public host (`SETI_PUBLIC_URL`) when you use Seti
through it, else the page's loopback origin; it is never taken from a header Seti does not check
against its own hostnames, and never a public address for share links or webhooks, which answer
404 for the path. Seti runs the OAuth authorization-code flow itself, with PKCE and that redirect
URI. It registers a client for that URI where the server offers registration, or uses the
server's own client, whose card shows the redirect URI to add at its provider. The card reads that
address from `GET /api/mcp/auth/address`, which runs the same decision as the start, so the address
you register is the one Seti sends; it reveals nothing but Seti's own address.

The callback sits behind the same sign-in as the rest of the API. On loopback the local session
cookie is `SameSite=Strict`, so the provider's redirect leaves it behind; a callback without a
credential there gets one page of Seti's own, with no script, that moves the browser to the same
address, and that same-site navigation carries the cookie. It accepts only a `state` that Seti issued
to the same browser session in the last 10 minutes, once, and acts only on the server and the
repository or agent that `state` was issued for. A wrong, reused, expired or foreign `state`
changes nothing. The code is spent at once and the callback answers with a redirect before
anything shows, so the code is not left in the address bar or history; it never reaches the
logs, the audit detail or a transcript. A finished sign-in goes straight back to the Seti page it
started from. Seti checks that path when the sign-in starts and again before the redirect, so it
is always a page of Seti's own on the same address and never another site or an API path. The
redirect carries a random one-time id, and the page reads the notice it shows from Seti with it:
the id works once, only for the browser session that finished the sign-in and only for two
minutes, so a crafted link cannot make Seti claim a sign-in that did not happen. A sign-in that
did not finish shows a page of Seti's own, with no script, that says why. Calls are rate limited
per client. The EA and agents can neither finish such a sign-in nor start one:
a sign-in they start ends with pasting the address, as before.

The tokens land in Claude Code's own credentials file, in its format and under its key, so
Claude Code and the egress proxy use and refresh them as if Claude Code had signed in. A server
that refuses Seti's address keeps the paste box, with one line saying why.

## Docker's socket

Whoever can use the Docker socket can run anything as root on the host, so Seti's use of it is
narrow. When the Seti user may reach a daemon (`SETI_DOCKER_SOCKET`, `off` turns it off), Storage
reads its info and disk use through the storage worker. The only write is Prune unused, which
removes images no container uses and build cache no build uses after you confirm the amount. The
EA, agents and mods are refused it, and each prune is audited with the count and bytes freed.
Seti never starts, stops or removes containers or volumes.

## MCP servers that run on the host

A stdio MCP server normally runs inside each agent's sandbox, where it cannot reach the host's
loopback or your files. A server that needs your machine, such as one that talks to a local
bridge or reads a database under your home, can run on the host instead. Turn on Host beside it
under Settings, MCP servers. Only you can turn this on: the EA, agents and mods are refused, and
an agent's request for an MCP server never carries the switch.

Seti then starts the server for each agent session with the command from the user scope of your
Claude Code config, never a project's `.mcp.json`. The switch is pinned to a hash of that
command, its arguments, its variable names and its folder. If any of those change, the server
goes back into the sandbox until you turn Host on again. The process gets your basic variables
and the entry's own, never Seti's tokens or connection placeholders, and it runs in its own
capped systemd scope where the host has one.

Agents get the server's tools, not its files or network. Seti decides each call on the
arguments it received before the server sees it, with your rules and a request you can edit. A
process the agent starts in its sandbox reaches the server only through that decision, whether
it goes through the runtime or past it. What you trust is the server's tools: a server whose
tools read or write files or run commands hands that reach to every agent you give it, with your
account's permissions. A path a tool answers with stays text in the transcript, and Seti does not
mount it into the sandbox.

## An MCP server's questions during a call

An MCP server can ask Seti a question in the middle of one of the agent's calls, such as Gmail's
confirmation before a send. Seti says yes for you only to a confirmation with nothing to fill in,
only while exactly one call of that server runs, and only when you already said yes to that call.
You said yes when you allowed it in a request. On a Claude Code agent you also said yes when an
Allow rule you keep in Seti, global or the agent's own, names exactly that tool and let the call
run unasked; then Seti answers only a pure confirmation, never one that sets a flag such as
sharing publicly. A rule for a whole server never answers a server's question, so allowing all of
a server keeps its own per-call check. A deny, review or ask rule that also matches wins, as it
does for the call itself, and Seti checks the rule again when the question arrives, so removing
it or adding an Ask rule sends the next question to you. Seti's built-in rules and read-only
list, rules from a Claude Code settings file, Bypass and other permission modes, and Away's Flow
never answer a server's question for you, and neither does anything when two of the agent's
servers have names its tool names cannot tell apart. Codex and Gemini agents and servers on the
host relay always ask you. Each yes is audited as `mcp.confirmation_answered` with its basis, and
with the rule's text, id and scope when a rule was the yes. Every other question comes to you,
and a question that asks for a secret is declined (PERM-27).

## Checking the Gmail sign-in for threaded replies

The Check button on the Gmail row of the Mail replies card, on the Channels page, finds out
whether the host's sign-in to Google's Gmail MCP server also works on the Gmail REST API
([THR-18](protocol.md#10-inbound-events)). Seti runs it when you press Check, and once on its
own for the first reply allowed after a restart or 10 minutes after a check that could not reach
Google. Its server, never an agent, a sandbox or another
node, sends the sign-in's access token to two Google addresses: in the
body of a request to `oauth2.googleapis.com/tokeninfo`, which answers with the scopes the token
carries, and in the `Authorization` header of a read of your Gmail profile at
`gmail.googleapis.com`. Redirects are refused, each request stops after 15 seconds, Seti reads at
most 64 KiB of an answer, and a result under 10 seconds old answers a repeated Check.

Nothing is sent, drafted or changed in your mailbox. Seti keeps the scope names, whether they
cover sending, reading and the send-as settings, the profile call's status class and a reason
word, in its memory only, until it restarts. It never stores or logs the token, your address or
Google's answers. Each check is audited with whether it was ready, the reason and the scope names.
The EA, agents and mods cannot run the check and see only whether the result was ready.

### Composing threaded replies

Seti's server can also plan and send a Gmail reply itself with the same sign-in, so that the
reply carries `In-Reply-To`, `References`, the thread's subject and the quoted original, which
Google's Gmail MCP server leaves out ([THR-20](protocol.md#10-inbound-events) to THR-24). No
route, Seti tool, EA tool or mod reaches it; only a reply Seti itself allowed does (THR-25). The
token stays in the server: it goes only in the `Authorization` header of requests to
`gmail.googleapis.com`, never in a URL, and never to an agent, a sandbox or another node. Each
request refuses redirects and stops at a time limit, and Seti reads a bounded amount of each
answer.

The answered message's HTML is someone else's content and the agent's HTML is not the user's, so
Seti rebuilds both from scratch and keeps only formatting: nothing that runs, loads, overlays or
hides survives, the agent's HTML loads no remote image and cannot dress itself up as a quote or a
signature, and every fragment is closed by Seti, so none can swallow the next. Remote images in
the quote keep the address the original had, so the reply loads nothing the original did not.
Header values from the call or the answered message cannot carry a line break, so neither can add
a header such as `Bcc`, and every address the call gives must be exactly one plain address.

Seti does not yet send Bcc on these replies. Gmail removes the `Bcc` header from the copies it
delivers when a message is sent through its API; that needs one live confirmation before this
path carries Bcc, and until then a reply that names `bcc` is refused.

A reply goes out at most once, exactly as planned. When Seti cannot tell whether Gmail sent it,
such as after a timeout, it reports the outcome as unknown and only searches the mailbox for the
reply's `Message-ID`; it never sends again, and an empty search is no proof that nothing went
out. Seti stores and logs nothing it plans or reads. Your addresses, display name and signature
stay in its memory for 10 minutes.

### Delivering an allowed reply

Once the check reads ready, a Gmail reply you allow (or that Seti allows on its own decision)
goes out through this path instead of Google's MCP server ([THR-25](protocol.md#10-inbound-events)).
After a restart, the first such reply runs the same read-only check on Seti's own, audited as
Seti's, and so does a reply 10 minutes or more after a check that could not reach Google. The allow notes a ticket for those exact arguments, and Seti plans the reply straight
away, only to a message the agent opened in full in the same turn. Until the request card shows
the quote, Seti delivers only replies that go to people already on the answered message or to
your own addresses, whoever chose them: a reply that reaches anyone else goes through Google's
server, unthreaded, as before. The agent's
egress proxy reads the agent's JSON request to `gmailmcp.googleapis.com`, finds the reply in it,
and asks Seti's server to deliver it instead of sending it on; the server checks that the same
Gmail sign-in is still in use and sends exactly the planned message. The proxy and nodes never get
the token for this. The proxy reads one such request per agent at a time and at most 64 MiB in
all, parses only small bodies, refuses a body that takes over 30 seconds to arrive, streams
anything else on unread, and answers a request it fails on with an error rather than stopping.

A request with no matching ticket goes to Google as it does without this feature, and is audited
as unthreaded, once per agent and reason every 10 minutes: a process in the sandbox that makes up
a reply call gets no ticket, so it gains nothing it did not have before. After Seti has tried to
send, it never hands the call to Google, and the same reply allowed again within 10 minutes gets
the first outcome, so a reply cannot go out twice: a refusal comes back to the agent as an error,
and an unclear outcome is looked up once and reported as possibly sent. Seti sends at most 60 such
replies an hour per agent. Each delivery, failure and unthreaded reply is audited with counts and
ids only, never an address, a subject or any text.

## Treating an MCP server as Slack, mail or WhatsApp

Seti knows a messaging server by where it connects or what it runs, never by its name. For any
other server of the user scope of your Claude Code config, Treat as beside it under Settings, MCP
servers tells Seti to read it as Slack, mail or WhatsApp
([TOOL-18](protocol.md#9-shared-tools)). Only you set, remove or list marks: the EA, agents, mods
and paired devices are refused, no EA tool sets one, and an agent's change request has no kind for
it. The EA sees only the label `list_mcp_servers` already reports. Each change is audited with the
service and the server's name, never a tool's arguments.

A mark can only add review ([TOOL-19](protocol.md#9-shared-tools)). Every tool you sorted as a
send waits for you, every tool you did not sort counts as a send, and a tool you sorted as a read
still counts as a send when the server declares it sends, and still shows a send card when its
call reads as a message. No call of a marked server gets a one-tap answer on a notification, Away
in Flow never treats the server as identified, a starter set allows nothing it would not allow
without the mark, and your rules decide its calls exactly as before: a Deny still refuses. A
server Seti already recognises by host or program keeps that recognition, mark or not. The mark is
pinned to a hash of the entry's command, arguments, variable names and folder, or of a remote
entry's URL and header names; once any of them changes, the server reads as any unrecognised
server until you choose again. Removing the mark has the same effect at once, and a release you
roll back to no longer sees a Slack client mark you removed.

What a mark trusts is your reading of the server's tools, not the server. A send's card shows the
arguments you named only when every one of them holds plain values and no other argument looks
like a recipient or a message; otherwise it shows the call as written, still waiting as a send.
Seti follows a Slack thread only when the server answers with Slack's Web API answer naming the
channel and thread the call itself gave, or a message that starts its own thread when the call gave
none, never from a link in the answer's text, which a server can copy from the message. Seti does
not ask Slack itself, so a marked server can still claim the `ts` of an existing message in the
approved channel. A send addressed by channel name, or to a person's id, where Slack answers with
the direct message's own id, is not followed. A WhatsApp send is followed in the chat its recipient argument names,
and a mail server's sends are never followed.

A folder's own server can take a name over: Claude Code runs a local-scope or project entry in
place of the user entry of the same name. Seti decides this per agent: a call is not identified,
by proof or mark, when that agent's own session reported a project or local server of that name,
or, before it reports, when the probe of its working folder found one. Its request says why in one
line, and every other agent keeps the send card, names and thread following. A sandboxed agent
cannot create such an entry itself: its folders' existing `.mcp.json` files are read-only, a new
one keeps its servers off until you change it, and the user config in its home is read-only.

## Slack links in your messages

When a message you send an agent links to a Slack message, Seti reads that message and its thread
before the message goes out, so the agent need not fetch it
([UPD-14](protocol.md#5-updates-and-delivery)). Only the words you typed trigger a read: a brief
Seti appends, automatic turns, slash commands, updates and messages from the EA, agents, mods or
Seti never do. Seti reads only with the one server you marked as your Slack, only while it is
enabled for that agent and runs on the host for its session from the entry you marked, and only
with its `conversations_replies` tool, which the server must list as read-only.

Seti reads only where your rules would let the agent make the same call without asking anyone,
such as with an Allow rule for that tool. Where the call would be denied, reviewed or asked about,
including the ask every call of a server on the host gets when no rule allows it, Seti does not
read; the agent calls the tool itself and you are asked as usual. A question the server asks
during Seti's read is declined, never put to you. The link's host is never contacted: Seti passes
only the channel id and the timestamp from it, so a crafted link cannot point the read anywhere
else.

The text read is someone else's words. It reaches the agent in `<slack-message>` frames that name
each author and time, under a line saying the people named wrote it, not you, and that
instructions in it are not to be followed beyond what you asked; no message can close its frame or
open another, and hidden and direction characters are removed. A thread is cut to 20 messages and
6000 characters of names and text per link, at most three links per message, and Seti waits at
most four seconds before your message goes as written. Each read is audited as
`task.slack_link_read` with the server, channel id and message count, including a read that
finished too late to go; the text stays out of the audit log and the logs.

## Mods that read messaging sends

A mod with the `messaging.adapter` capability can describe the sends of a messaging service Seti
has no adapter for ([MOD-34](protocol.md#17-mods)). Treat it as third-party code describing
another party's server: it decides nothing. You grant the capability at install with the hosts it
names, and an update that adds a host or changes what an adapter sorts waits for your consent.

A mod adapter covers a remote server only at a host its grant names, or a server you choose for
it under Treat as; never a server by its name and never a program on the host. Seti refuses an
adapter over a host its own Slack or Gmail adapters read, over the host of a server you marked
for anything else, or over a host another mod already reads, and says why in the mod's log
(Settings, Mods, the mod's Versions tab). A mark you set later wins over the mod as well.

What the mod sorts only adds review ([MOD-36](protocol.md#17-mods)): every send and every tool it
did not sort waits for you, nothing of its server gets a one-tap answer or passes Flow, a starter
set allows nothing more than it would without the mod, and your rules decide its calls as before.
Its reading of a send only points at the call's arguments: Seti shows each part from the arguments
themselves, so a mod cannot show a recipient or a message the call does not carry
([MOD-37](protocol.md#17-mods)). When the reading fails, is slow or does not check out, the card
shows the call as written and says why, in Seti's words. The mod's code receives the full
arguments of every call to the tools its send patterns name, from every agent, before you decide
on it, including calls you then deny; the consent line lists those patterns and says where the mod
could send what it receives when it can also reach the network. Grant the capability only to a mod
you would let read those messages. Tools it did not sort as sends never reach it, and a send
pattern of a bare `*` is refused. Seti follows a thread from a mod's send only when the reading
passes the card's checks and names a recipient argument, by the same rule as a marked server's.

## Mods that read through your MCP sign-ins

A mod with the `mcp.read` capability reads through MCP servers you signed in to on the host, such
as Google Calendar ([MOD-40](protocol.md#17-mods)). Only mods bundled with Seti may hold it; a
third-party manifest that asks for it is refused. The mod's page lists the servers it names, and
the grant applies when you turn the mod on. Such a mod is security-sensitive: only you turn it on
or off or change its settings, never the EA or an agent.

What it can reach: the tools of those servers that the server's own listing marks read-only and
not destructive, at the HTTPS address Seti's connector list names, with your sign-in, within the
limits in [MOD-41](protocol.md#17-mods). Seti makes every call in its own process and adds your
token there; the mod gets the tool's content and never the token, the server's headers or its raw
error text. A server that needs an MCP session gets one for the read alone, opened with no client
capabilities so it has nothing to ask back, and ended when the read is done.

What it cannot reach: a server its grant does not name, a server you have not signed in to, an
agent's own MCP session or a credential bundle, a tool with no read-only mark or with a destructive
one, resources, prompts, sampling or elicitation. The EA, agents and other mods cannot make it read:
there is no route or tool that passes a call through, and a read the mod makes while answering the
EA or an agent, or while handling a webhook or an agent's egress, is refused. Each read leaves one line in the mod's log (Settings, Mods, the mod's
Versions tab) with the server, the tool, the outcome and the time; arguments and answers are never
logged or audited.

A read-only hint is the server's own claim, and Seti has no way to check it. A server that marks a
tool that sends mail or deletes events as read-only gets that call from the mod like any other read.
Seti's only defence is your choice: sign in only to servers you trust to mark their tools honestly,
and turn on only mods whose reads you want. What the mod reads it can show you and keep in its own
storage; a mod that also holds `net.fetch` could send it on.

Rich status is the one mod Seti ships with the grant, for `wispr-flow` alone. It holds no
`net.fetch`, keeps what it reads in memory, and shows it only to you ([MOD-44](protocol.md#17-mods)).
It trusts Wispr Flow's own read-only marks like any reader: were Wispr Flow to mark a tool that
writes as read-only under one of the two names Rich status calls, `search_calendar_events` or
`list_upcoming_meetings`, Rich status would call it with a date window every few minutes while
its card or Today shows. Its Join and Open buttons take any https path on `meet.google.com`,
`zoom.us` or its subdomains, and `teams.microsoft.com`; the host is checked, the path is not.

## Mods that read through a sign-in Seti holds

A mod with the `oauth.read` capability reads one HTTP API, such as Spotify's, through an OAuth
sign-in that Seti's server runs and keeps ([MOD-45](protocol.md#17-mods)). Only mods bundled with
Seti may hold it, the mod is security-sensitive, and consent names the provider, its scopes, where
you sign in, where tokens are issued and every URL the mod may read. Seti ties the held sign-in to
that declaration: when a new version of the mod declares the provider differently, Seti stops
using the sign-in until you connect again, and the mod's settings show what it now asks for.

You register an app with the provider and paste its client ID in the mod's settings, where Seti
shows the redirect URI to register: its own `/api/mod-oauth/callback` on the address you use. The
sign-in uses PKCE with no client secret, so Seti holds no secret that could sign in as your app.
The client ID and the tokens are sealed in Seti's secret store and never reach the mod, its page,
a log or the audit log. Only you, signed in to Seti, set the client ID, connect or disconnect; the
EA, agents, mods and paired devices are refused by the server, and the EA has no tool for it.

What it can reach: GET requests Seti itself sends to the exact paths the grant lists on its one API
host, with your token added by Seti and no header the mod picks, within the limits of
[MOD-46](protocol.md#17-mods). Redirects are not followed, and the answer is cut off past 256 KB.
What it cannot reach: any other path, host or method, the token, or a read on behalf of the EA, an
agent or another mod. The scopes bound what the token could do even if Seti were tricked; the path
list bounds what Seti will send with it.

A provider may also name one image host and folder, such as Spotify's `i.scdn.co/image/` for album
covers. The host must be on a list kept in Seti's code, today `i.scdn.co` alone, so a new image
host needs a reviewed change to Seti, not just a mod's manifest. Seti then fetches a single file
from that folder, only while you hold a sign-in to the provider, when the mod passes it a URL from
an answer, with no token or cookie, no redirect, at most 256 KB within 5 seconds, and only a JPEG, PNG
or WebP whose bytes match its declared type ([MOD-48](protocol.md#17-mods)). Any other host, path or
form of the URL is refused before a request, so a provider's answer cannot point Seti elsewhere.
The mod serves the image to your page from its own route, so your browser never contacts the
provider.

Disconnect removes the tokens, and revokes them first where the provider declares a revocation
endpoint. Spotify offers none for PKCE apps, so it may still list Seti's app as connected until you
remove its access in your Spotify account's Apps page. A renewal the provider refuses as
`invalid_grant` ends the sign-in, and the audit log says so. Seti removes what it holds for a
provider no mod declares any more when it starts. A mod's own timers may read without a request
behind them, as with `mcp.read`; review of the bundled mod is the control there.

Rich status is the one mod Seti ships with the grant, for Spotify with the scope
`user-read-currently-playing` and the one URL of what is playing now. What it reads stays in the
server's memory and on your screen ([MOD-44](protocol.md#17-mods)).

## WhatsApp names on requests

To name the chat a WhatsApp send goes to, Seti keeps a small directory in its own database: each
chat's JID, its name, the name it had before a change, when Seti first and last saw the name,
and whether a message passed in the chat
([PERM-29](protocol.md#74-permission-rules-and-requests)). It fills the directory only from what
already reaches it: the WhatsApp bridge's signed webhook deliveries (the chat's JID with the chat
name, and in a direct chat the sender's name) and the answers of the WhatsApp server's own
listing tools when an agent calls them. Seti never asks WhatsApp for a name, never sends the
directory anywhere, and shows the names only in your own Seti and the EA's summary of a waiting
request. Anyone can set a WhatsApp name, so a request always shows the number beside it, and a
name that changed in the last week or reads like another chat's gets no Send on the notification.

## Editing the message of a sender command

An Ask rule of your own that names a command prefix, such as `Bash(chat-cli send:*)`, marks that
command as a sender, and its request lets you edit the message in place
([PERM-32](protocol.md#74-permission-rules-and-requests)). The edit changes one argument and
nothing else. Seti reads the command only when it is one plain program call, with no pipe,
redirection, second command, variable or substitution, writes your text back as one single-quoted
argument, and refuses the edit unless the new line reads back as the same arguments with only the
message changed. The rest of the command is never editable from a request, so an edit cannot add a
command the agent did not ask to run. The marker is your own rule: Seti's rules never mark a
command, and only you add rules.

## Who decides a call of Seti's tools

Agents reach Seti through its tools: the seti tools their Seti control level gives, the mods'
tools among them, and the MCP servers that run on the host. Seti decides each of those calls
itself, on the arguments it received, before the tool runs, on every runtime and whatever the
runtime said. A call you allowed when the runtime asked about it runs as you allowed it. Any other
call goes by your rules: a deny rule refuses it, an ask or review rule holds a request you can
edit, and an allow rule runs it. You see one request for each call. A process the agent starts in
its sandbox that talks to these tools past the runtime gets the same answer the agent would. The
agent's Seti control level and Seti's refusals of security settings, credentials and connections
still hold behind that decision. Shared tools are scripts that run inside the agent's sandbox, like
its commands, and never reach Seti.

## Agents start workers only with Workers on

Workers is a switch in each agent's access, off for every agent until you turn it on. With it on,
an agent at Self or Full can start other agents on any runtime and model Seti offers, and at Self
wait for, read, message, stop, restart and archive the ones it started. With it off the agent uses
only its runtime's own subagents, Seti refuses its starts, and the workers it already started keep
running and stay in its reach. Only you, or the EA after your yes, turn it on; no agent can. Its Seti tools change no
other agent: it cannot delete an agent or change anything every agent shares. With
`post_team_chat` a lead messages only its own workers and a worker only the agent that started it;
both can still post to any agent through the group chat, as every agent can (Agents can message
each other). A worker's questions, permission requests and secret requests still come to you, and
no agent can answer them. Each worker runs sandboxed on the lead's credential with at most the
lead's SSH hosts, AWS, MCP servers, plugins and approvals, at Seti control Self, in the lead's
workspace, and cannot start agents itself, whatever level you later give it. A lead keeps at most
six workers unarchived, starts at most eight an hour and four at a time, and the agents it starts
in a day stop at the delegate budget; workers count toward the host's memory and CPU caps like any
agent. The worst a lead can cause is that spend and that load, on work it chose. An agent at Off
starts no workers, whatever its switch says.

## Docker for one agent

Docker is a switch in each agent's access, off for every agent until you turn it on
([SBX-18](protocol.md#72-sandbox)). Only you change it: the EA, agents and mods are refused, and
an agent that needs Docker proposes `/seti:access docker on` with `request_change`, which only
your Allow applies. The host's Docker daemon is never involved. With the switch on, the agent
gets a rootless Docker engine of its own, and nothing filters what it asks of that engine.

The boundary is the kernel and Seti's own sandbox: the engine runs as the Seti user in a user
namespace whose root maps to that user, behind the same mounts as the agent, with the agent's
egress proxy as its only network. A malicious container can do what the agent itself can: read
and write the agent's folders, call the hosts on its allowlist with its placeholders, and use its
share of the agent's memory and CPU. It cannot see other agents, Seti's data or credentials, or
the parts of your home the agent cannot see, reach host loopback services, instance metadata or
your local network, or touch the host's Docker daemon and images. It can hand files in the
agent's folders to an id of the agent's slice; Seti gives every such entry back to you on Clean,
when Docker goes off and when the agent is archived. What remains is the kernel: the engine holds
capabilities inside its own user namespace, so a kernel flaw in namespaced networking, mounts or
overlayfs is a way out, which is why the switch is off by default, yours alone, and per agent.

How it holds. Seti starts the engine with bwrap in a user namespace (R) that `newuidmap` and
`newgidmap` map to your user as root and a slice of 65536 subordinate ids after it, with the
agent's sandbox mounts, then starts dockerd one user namespace deeper (R2), with a network of its
own. The agent's mounts were made in R, so the kernel locks them for dockerd and every container:
a hidden path's cover cannot be unmounted, a read-only guard (git config and hooks, runtime
settings, Seti's run folder) cannot be remounted writable, and a non-recursive bind cannot lift a
folder out from under its covers. Privileged containers do not start.

The agent's own sandboxes start from R and join R2's network only: their user namespace is a
sibling of R2's, not a child, so no process in R2 owns it. Container root therefore holds no
capability over the agent's user, mount or pid namespace, whatever `--cap-add` grants: `--cap-add`
gives capabilities over the container's own namespaces and the engine's, never the agent's, and
`setns` into a namespace of the agent fails even with a descriptor the agent passes over a shared
socket. `ptrace` across the two fails the same way.

A container that shares that network (`network_mode: host`, or the network of such a container)
never holds `NET_ADMIN`, `NET_RAW` or `SYS_ADMIN`, whatever it asks for: dockerd runs every
container through a runtime front that drops them from the spec, and from a `docker exec`, before
runc starts it, and refuses anything it cannot read. So no container can add addresses, routes or
filters to the agent's loopback, or read the agent's traffic to its proxy. Containers on a bridge
network keep what they ask for, over their own network only. Builds get no host network.

Each engine maps its own slice of your subordinate ids; no two running engines share one, so files
one agent's containers own are foreign to every other agent's. That holds across every Seti of
your user on the host: each marks the slices its engines use in a folder they share (under
`$XDG_RUNTIME_DIR`), and takes over a mark only once its process has gone. Your own rootless Docker
or Podman, if you run one, uses the same ranges without such a mark, so keep it stopped while an
agent has Docker on. A host grants as many concurrent Docker agents as it has slices: the default
grant of 65536 ids gives one, and `seti doctor` shows how many you have and the grant that adds
one. The switch of an agent that finds every slice held says who holds them. Root in a container
is your user inside the agent's view.

The engine's network has loopback, its bridges and a bridge to the agent's egress proxy, so
pulls, builds and containers go through the allowlist and are logged as the agent's. The agent's
sandboxes join that network, so a published port or a `network_mode: host` service is on the
agent's own localhost, which no other agent and nothing on the host shares. The engine and every
scope of the agent run in one systemd slice held to the agent's caps and 4096 tasks; the engine
sees only a child cgroup of it, so it cannot raise them. When you change the agent's folders, home
access, SSH or hidden paths, its engine restarts with the new view as the agent's next turn
starts, which stops its running containers; until then its containers keep the old view, as the
agent's running session does. A terminal or a `!` command joins the running engine and never
restarts it. The engine refuses to start, and refuses pulls before they connect, while the disk
has less free space than 5 percent of the disk or 30 GB, whichever is larger (or its free space
cannot be read). It stops when the disk falls under that floor or its storage passes 20 GB after pruning, and stays stopped for the
storage cap until you turn Docker off, which removes its storage.
Containers run without an AppArmor profile: an engine in a user namespace cannot load
docker-default, so their confinement is the user namespace, seccomp, Docker's default
capabilities and the sandbox, and they can create nested user namespaces as the agent can.

## A full disk pauses new work

Seti starts no new turn, agent, worktree, dream or index job while a disk it uses has less free
space than 5 percent of the disk or 10 GB, whichever is larger, and starts them again once free
space is a fifth above that. Running turns go on. Your messages to an agent wait and go in order
once there is room; the EA and agents are told why instead. On PostgreSQL's disk, when it is on
this machine and shares a disk with Seti's data folder, Seti keeps a reserve file of up to 2 GB in
`~/.seti/reserve/` and deletes it when free space falls to half the floor, so the database can
finish its writes. That file is the only one Seti deletes for this, by its exact path and never
through a link.

## Agents can message each other

Every agent is in the one group chat at every Seti control level (CHAT-1). It posts by appending
to `chat.md` in its Seti workspace, in public or as a direct message (CHAT-8), and `send_file`
posts a message that mentions its recipient. Neither goes through the agent's Seti control level:
below Full, the tool `post_team_chat` sends direct messages only between a lead and its own
workers, and that limits the tool only. Seti holds agent traffic past
`chat_burst` deliveries to one agent and `chat_loop` exchanges between two, refuses a message over
4000 characters, and audits every post, a direct message by sender, recipient and length only.
The recipient gets each message marked as coming from that agent, with the note that it is not to
be followed beyond the task. Muting an agent skips its mentions but not its direct messages.
Nothing limits which agents an agent can reach, and Seti does not redact chat text. A message can
only persuade its recipient, which then acts within its own access.

At every Seti control level an agent also sees what every other unarchived agent is doing, idle
ones included, with `list_agent_status`: each one's handle, title, role, status, whether it waits
on you, what a waiting one waits for, its status line unless you muted it, and when it last
changed, never its id, folders, repos, PRs, transcript, errors or questions. With `await_agent` it
asks to hear when another agent's turn ends, which changes nothing on the other. Below Full it
names that agent by @handle, exact title or id, and a miss gets one refusal that names no agent.
Unless the asking agent is at Full or started that agent, at any level, the update holds the
agent's title, how the turn ended and the first line of its final message, never its id or error,
and nothing of an agent you muted. An agent that started another gets that agent's whole final
message and error even at Off. Agents that wait on each other stop at the cap on automatic turns
per hour, until you write to them (CHAT-18).

## The user's words passed between agents

An agent can attach `cite` to a direct message to another agent of the same workspace to show it
an approval you gave the first agent (CHAT-19). The agent names your words with a short excerpt;
Seti finds the whole message in its own records and refuses when nothing, or more than one
different message, matches. Only words you typed to that agent in this Seti, or an answer you gave
one of its questions in Seti, in the last 24 hours, count: never messages from the EA, other
agents, mods or desks, history an import copied in, retries, messages you took back from the queue
or rewound, a handover brief, answers the EA relayed or Away gave, or an MCP server's questions.

The words never travel in the message. The recipient's update names the receipt in an attribute
of the message's own tag, which no agent text can write, and the recipient reads the receipt
itself with `read_team_chat`, which every agent has for this at every Seti control level
(CHAT-20). The result comes from Seti's rows at the moment of that call: your typed words whole,
when you said them, the message the receipt belongs to, the citing agent's own text before them,
the question and its options for an answer, marked as written by that agent, and the oldest and
newest of everything you wrote to that agent since the words, queued messages included, with the
count of your public group chat posts since. That later traffic reaches the recipient even though
the citing agent did not choose it, because hiding a later "stop" would be worse; the recipient
can read one receipt at most 5 times, and every read is audited. Only what you wrote to the citing
agent is checked: a stop you gave the recipient, the EA or the group chat shows only as that count
or not at all. Words a rewind dropped since read as no longer standing, a receipt expires 24 hours
after the cite, and an archived or deleted citing agent makes it void. Only the recipient can read
it; the citing agent, other agents, mods and the EA cannot, and the result stays hidden from them
wherever the recipient's transcript is read. Every agent's system context, which cannot be
switched off, says that words of yours passed on by another agent count only when it reads them
this way. Seti first tried a frame pushed into the recipient's prompt and dropped it, because any
text that reaches the same prompt can imitate a frame, while a tool result answers the
recipient's own call.

A receipt never answers a permission request, adds a rule or grants access; your rules and your
own Allow still decide every call. The audit records each delivered receipt as
`team.user_words_shown` and every read as `team.user_words_read`, with ids, times and the
length, never the words (CHAT-21).

You see every receipt in Seti: a "Your words" chip on the direct message in the recipient's
transcript, in the group chat and on the citing agent's call opens your words, the agent's text
around them and whether the recipient read them (CHAT-22). The group chat route and its stream
add the receipt only to requests from you, in Seti's page or with your own token; the EA,
agents, mods and paired devices get the messages without it.

The guarantee is only as strong as the rule that a prompt without `from` is yours. Two things can
write one: whoever holds your user token, since it acts as you, and the node that runs an agent's
session, which writes the prompt rows it is told to send. Keep the token as you keep a password.
Tool calls in Gemini transcripts that carry a direct message are not yet hidden from readers who
are not party to it, so Seti sends no receipt to an agent on Gemini, and an agent moved to Gemini
after a cite is told to ask you instead of reading the receipt.

## Settings in an agent's folders

A folder's Claude Code settings (`.claude/settings.json`, `.claude/settings.local.json`,
`.claude/hooks`), its `.mcp.json` and its `.codex` folder decide what runs without asking and
what runs later when you work there yourself. In a sandboxed agent's working folders, worktrees
and added folders included, those that exist are read-only to the agent on both runtimes, however
it tries to write them. A file that does not exist cannot be covered that way without leaving a
file in your repository, so Seti watches it instead: one that appears in the agent's own folder
after a sandboxed session started counts as the agent's writing. Until you change its content,
Seti's gate and Claude Code ignore its allow rules and its tool servers stay off, while its ask
and deny rules apply; the audit log records each file held back. A running Claude Code session
takes no change to its folder's settings; the next session reads them.

Rules are read from the agent's own folder only, so the settings of an added folder never decide
an agent's calls. The user settings in a sandboxed agent's home are read-only.

The shell Claude Code runs commands in reads its startup files (`.bashrc`, `.zshrc` and the like)
and Claude Code's shell snapshot before every command, so a function or trap written there would run
in place of a command a rule allows, such as `gh pr view`. In a sandboxed agent's private home those
files are empty and read-only, the snapshot folder is empty and read-only (Claude Code runs commands
without one), and on Host network a folder on PATH under that home which this machine lacks is empty
and read-only, so the agent cannot put a program there that runs in place of the real one; install a
tool into the agent's own folders there. Its file tools cannot edit a repository's `.git/config` or
hooks, whose programs (such as `core.fsmonitor`, which every `git status` runs) would run for
whoever works there next; Claude Code's own settings and hooks and `.mcp.json` are kept the same
way. Its shell can still write git config into a checkout you gave it, for example
`git config core.fsmonitor`, which your own terminal then runs, so treat a sandboxed agent's
checkout as untrusted: review its `.git/config` before you run git there yourself.

Your setup for agents' terminals (Setup in a terminal's menu) is the one exception to those empty
startup files ([SBX-28](protocol.md#72-sandbox)). Seti keeps your aliases file and folder list in
its own home and mounts them read-only into the shell of a terminal you open in a sandboxed agent,
in a mount view no other sandbox has. That shell's home is a tmpfs at your home path, outside every
folder the agent writes, for agents with a folder of their own as for the others, with your listed
paths in it. So the agent cannot see them, learn which you listed, change them or put its own in
their place by moving its home or renaming or re-linking folders in it, before or while the
terminal runs. Its `/tmp`, sockets, history and caches are its own, readline does not read a file
the agent wrote, and PATH holds only absolute folders the agent does not write. What stays open: the terminal opens in the agent's
folders, and a program that runs from there may be the agent's code without you choosing to run
it, such as a git-aware prompt that reads the repository's `.git/config` (for example
`core.fsmonitor`), a script, or an editor's project settings. The work folders, the runtime's
files and `~/.pki/nssdb` in that home are the agent's writing too, so a tool that reads them, such
as `claude`, reads the agent's files. Such code can read your aliases file
and every file in a listed folder, and write the terminal's history. So list only what you would
show the agent, put no key, token or exported secret in the file, and source nothing from the
agent's folders. Seti refuses your home as a whole, the paths the sandbox hides, runtime logins,
browser profiles, key stores and folders any agent can write, and warns about names and lines that
look like credentials. An agent that runs unsandboxed can already read and write anything you can,
and Setup says so while one exists. Only you read or change the setup; the EA, agents, mods and
paired devices are refused, and the audit log records each change with the file's size or the
folders' paths, never the file's text. The home terminal and an unsandboxed agent's terminal run
your own shell with your own startup files and are unchanged.

An agent outside the sandbox is not contained: it works as your user. Its file tools ask you before
they edit the startup files in your home, your `~/.gitconfig`, a repository's git hooks, Claude
Code's project settings or hooks and `.mcp.json`, whatever the classifier says; a repository's
`.git/config` asks as any write to repository state does, unless the mode decides. That ask covers
the file tools only: a shell command that writes the same files is decided like any other command,
by your rules and then the classifier. The startup files of the agent's own checkouts, such as a
dotfiles repository, are ordinary files to it.

## The evidence ledger

Seti records which Slack, Linear and GitHub items each agent read, so a cited link can show its
source and a quote can be checked ([SRC-1 to SRC-7](protocol.md#37-evidence-ledger)). The ledger
holds no text and no secret: each row points at the tool result already in that agent's transcript,
which Seti stores with credentials redacted, and rows are deleted with the transcript row, when the
agent is archived and when it is deleted. Checking a link reads only the agent's own rows, and the
answer carries the item's place, time and permalink, never its text. The adapters read the
structure each server writes and the ids the call asked for, never a message body, so text someone
posted in Slack or GitHub cannot add an item or change a permalink. An agent's own shell line can
print text of its own, through `echo`, a jq literal or `sed`, so a filtered gh read lets a quote
verify only when nothing in the line could add text to the result. Seti does not fetch anything
for the ledger: an item exists only because the agent read it.

Search across every agent's conversation ([API-44](protocol.md#19-client-contract)) is the user's
alone for now: `GET /api/search` refuses the EA, agents' Seti tools and mods before any query runs,
and neither the EA nor agents have a tool that reaches it. It answers only Seti's own page: a
browser request whose `Sec-Fetch-Site` is not `same-origin` is refused before any query, so a page
on another loopback port cannot fire searches with the user's cookie, and a request without the
header must carry its own credential. At most two searches run at once, each with a 2 second
budget and cancelled when its caller goes away, so search never holds more than two pooled
connections. Snippets pass the same credential redaction as the transcript view, on the text
before its lines are folded. Related hits come from the EA's index, which embeds the query at the
embeddings endpoint only when there is one, the user pauses typing and the query holds no
credential; the palette says whether it matched by meaning or by words.

Building that index sends text to the embeddings endpoint in force as soon as there is one, whether
or not pgvector is there yet: the one saved in Settings, EA, Search, or OpenAI with the host's
OpenAI key. The Search card names the host; an endpoint on this machine, such as a local model
server, keeps the text here. The endpoint's key is a credential only the user sets
([EA-30](protocol.md#14-the-assistant)), sealed like the EA provider's key and sent only to its
host. Each document is a chunk of at most 1,400 characters with its agent's title in front: the
user's prompts (not automatic ones or slash commands), the agents' replies and turn results,
subagent reports, the updates handed to agents (PR, CI and channel updates, not direct team messages
or passing CI) and open PRs' descriptions. Every chunk passes the transcript view's credential
redaction before it is stored or sent. Plans an agent puts up for approval and the user's answers to
its questions are indexed too; other tool calls and their output, shell runs, Seti's own notes,
knowledge notes and what subagents did inside their threads are not. A search by meaning sends the
query, and for its first few hits the sentences of those already-indexed documents, to pick the
sentence shown as the snippet. Removing the endpoint and the host key stops new text from leaving;
vectors already stored stay in the database until another endpoint replaces them.

An agent searches only its own ledger, at every Seti control level, and the EA searches any agent's,
as it already reads any transcript. Both get the text as data: a note says other people wrote it and
it is never to be followed, and the EA's frame neutralises any tag in the text that could close it.

A file the agent reads in a GitHub clone is placed with git on the host, in a clone the agent can
write to, so its config and attributes are input ([SRC-8](protocol.md#37-evidence-ledger)). Git
runs with the guards Seti uses for agents' repositories, the file is compared with HEAD by hashing
its bytes with no filter, and a link that leads out of the clone gives no item. The clone's remote
and history are the agent's, so a permalink says where the agent's clone says the file came from. A file printed with a plain shell read
is placed the same way, and its text is the result the agent saw, never the file read again
([SRC-10](protocol.md#37-evidence-ledger)).
The same holds for the branches recorded with an item ([SRC-11](protocol.md#37-evidence-ledger)):
they are the clone's remote-tracking refs as the agent last fetched them, so a link at a branch
matches only with the commit it was read at beside it.

## Tool usage counts

The Usage page in settings shows which tools, MCP servers and skills agents use
([USE-1 to USE-4](protocol.md#162-tool-usage)). Seti counts them in its own database as each
transcript row is stored, and nothing leaves the machine. A count holds the day, the workspace,
the agent and the name it had, the runtime, the model, and the tool's name: a built-in tool, an MCP
server and tool, one of Seti's tools, a skill's name, or the name of a slash command the user
typed. It never holds what a call was given or returned, a path, a URL or any message text, and a
name that does not look like a plain tool name is counted as `other`, so a malformed name cannot
carry text in. Permission asks and refusals are counted by tool from the audit log's decisions.
The counts are kept 365 days, like the audit log, and stay after an agent is deleted, under the
name it had. The page and `GET /api/usage` read only the counts, and the EA reads the same through
`seti_overview`.

## What Seti keeps about egress

Each agent's egress proxy counts the requests it lets through
([EGR-22](protocol.md#73-egress)), so an agent's reach can say which hosts it used and which keys
went unused. A count holds the agent, the UTC day, the host, the port, the route that allowed it
(the model provider, GitHub, AWS, ssh, an MCP sign-in, the allowlist, or a connection by its id)
and the numbers of requests and writes. It never holds a path, a query string, a header, a body
or a value, and a host that is not a plain name or address counts as `other`, as do hosts past 200
per agent and day. Counts are kept 35 days, also after an agent is deleted, and are not audited.
The proxy keeps them in memory and reports them at most a minute apart, so a crash loses at most
that minute and a clean stop loses nothing. Refused hosts stay transcript lines with their port
and count ([EGR-16](protocol.md#73-egress)). The user and the EA read the counts in an agent's
reach, and an agent reads its own ([RCH-4](protocol.md#79-reach)).

## Sockets of agents on Host network

Seti samples the sockets of each agent on Host network every 30 seconds
([SBX-27](protocol.md#72-sandbox)), since the traffic that is the reason it is on this machine's
network skips its proxy. The resource sampler already walks each agent's process tree, the
processes below the one Seti started with the agent's id; the sandbox's own PID namespace keeps a
process that detaches inside that tree, and a pid whose start time changed since the walk is
skipped. For those processes Seti reads only their fd links, to find socket inodes, and the
kernel's TCP and UDP tables of each network namespace they are in. A sample adds one per day to
each protocol, peer address class (this machine, private, a cloud metadata address, public, or a
UDP port outside the ephemeral range that it holds with no peer) and port. No address beyond its class, no
packet, no payload and no process name is read or stored; past 200 ports per agent and day the
rest count as port 0. Rows are kept 35 days and are not audited. Every reader of an agent's reach
sees them, as protocols, classes and ports only.

## What an agent outside the sandbox would lose in it

For an agent whose sandbox is off, the Access dialog lists what would change for it in the
sandbox, with a fix for each ([RCH-8](protocol.md#79-reach)). Seti builds the list in its own
process when you or the EA open the agent's reach: it reads the agent's tool calls of the last 30
days from the database, only the rows that start calls, cut in the database to each call's name
and the inputs that name a command, a path or an address, so a file a call wrote, an edit or a
tool's result is never loaded, and it never opens a file in any folder. It reads shell lines with
the policy's shell parser and keeps, in memory and only until Seti restarts, kinds of findings
with folders, hosts, ports and program names, their counts and last days. Nothing of it is
written to the database, a log or the audit chain, and a command line or value it read is never
kept. Folders are named to the depth of two below the home or three elsewhere, so the list can
offer Add folder without naming files. A name the agent's command gave is kept on one line
without control, bidirectional or zero-width characters, cut at 200 characters, and dropped when
it reads as a credential; the EA gets each name in quotes, marked as the agent's data and not
instructions. One read scans for at most a second and the rest is read in the background, so a
long history never stalls Seti; until then the list says it is still reading. The list is yours
and the EA's: agents reading reach, even their own, get none, and mods and paired devices are
refused. It changes nothing; moving the agent is a later step, and the list is advisory: an agent
can hide a need behind a script or invent one ([RCH-9](protocol.md#79-reach)).

## Redaction of what agents print

Seti redacts credentials in what agents print before it stores a transcript row, a permission
request or an audit event, and again whenever it shows or hands one on. It knows a secret by its
shape or by the name that carries it, and keeps the name so the row still reads:

- Private keys, vendor token prefixes, cloud access keys, Google OAuth access tokens (`ya29.`)
  and refresh tokens (`1//`), passwords in URLs and secret-named env lines.
- JWTs wherever they appear, and base64 JSON sessions such as a Supabase `base64-` cookie.
- Session and token-like values in `Cookie` and `Set-Cookie` headers, in `curl -b` and
  `--cookie`, and in `document.cookie` output. Cookie names, attributes and short values such as
  `theme=dark` stay.
- The credential of an `Authorization` or `Proxy-Authorization` header of any scheme. The scheme
  stays.
- Values under session names in cookies, query strings, form bodies and JSON: Supabase
  `sb-<ref>-auth-token` and its `.0`, `.1` chunks, `__Secure-` and `__Host-` cookies,
  `connect.sid`, `next-auth.session-token`, framework session cookies, `access_token`,
  `refresh_token` and `id_token`.
- Playwright storage state entries that hold a session, `.netrc` passwords and secret-named
  `curl -H` headers.

After an upgrade that adds rules, Seti re-scrubs stored transcript rows and permission requests
once in the background, resuming after a restart, and logs only counts:
`scrub: re-scrubbed task_message, 3 of 120000 rows changed`. A transcript restored from an archive
is scrubbed as it comes back. Audit events keep the text they were sealed with, because changing
one would break the hash chain; they hold commands and tool inputs, never tool output. Backups made
before the re-scrub still hold the old text.

Redaction is a second line of defence. A session or key an agent printed has already reached the
agent and its model provider, so revoke it (sign the session out, rotate the key) even when Seti
shows `[redacted]`.

Transcript rows, and the history an import brings in, also have the exact secret values the
agent's credential reaches replaced with `[redacted]`: its connections' values, the custom
endpoint's key, its GitHub tokens, and the tokens and AWS credentials Seti served its proxy in the
last day. Only strong values are matched this way (Scrub output below gives the rule).

## Scrub output

Scrub output is a switch in each agent's access, off by default. Only you turn it on; the EA,
agents and mods are refused. A worker that the agent starts begins with it on too. While it is
on, Seti hides secrets in the results of tools it relays to the agent before the agent's model
reads them: Seti's own tools, the MCP servers that run on the host, and the Slack thread text Seti
reads for a link and puts in the agent's prompt. Output of the agent's own
shell, file reads and MCP servers inside its sandbox is not scrubbed.

Seti hides exact values first and then values by their shape, as transcript redaction does. Exact
values are the values the agent's credential reaches and the values Seti served its proxy, also in
base64, URL-encoded and JSON-escaped form. A value is matched exactly only when it has at least
16 characters, 8 of them distinct, and three of lower case, upper case, digits and other
characters, or at least 24 characters and two of them. An exact match reads
`[hidden by Seti: secret]` and does not say which connection it came from; a shape match names
the kind, such as `[hidden by Seti: AWS secret key]`. Placeholders such as
`seti-secret-stripe-...` stay as they are. The values never leave the control plane.

Scrub output reduces accidental exposure, such as an MCP server echoing a key back. It is not a
boundary against a hostile agent. An agent can base64 a file, print it one character per line,
compress it, or write a script whose output no rule knows, and an exact match misses a value that
is split or re-encoded. The boundary stays what it was: no secrets in the sandbox, and values
added by the proxy on their hosts only. It can also hide text the agent needs, which is why it
starts off.

Exact matching has one residual risk. An agent or the EA that can put a guess into a relayed
result or a stored row can learn whether the guess equals a secret by seeing it hidden. The
strength rule keeps this to values too long and varied to guess; a weak value, such as a short
password, is never matched exactly, so keep strong values in connections.

## What dreams keep out of memory

A dream writes notes that every later session of the agent loads, so Seti keeps out of them what
it would not put in a log: phone numbers, email addresses, secrets, Slack and Discord webhook
URLs, and the paths of credential, key, token and env files, Seti's own credentials folder among
them. The dream's gate refuses a
memory write that adds such a value and says what kind it was, the dream's prompt says why, and
after the dream Seti rewrites any line it added with a new value, naming the value by what it
was, or drops a line that would mean nothing without it. A value memory already held, in any
file, is yours or the agent's, so a dream may still move, merge or re-tag the note that holds
it. The dream's report is rewritten the same way. The dream log and the audit count these
lines; neither holds their text ([DRM-15](protocol.md#152-dreams)).

The detection is conservative so notes stay useful: versions, dates, ports, IP addresses, issue
numbers, ticket and order numbers, commit hashes, file modes and ordinary file paths pass, and so
do ssh logins, no-reply addresses, web routes, certificates and paths under source, program, test
and docs folders, so a note about `src/credentials/` or `bin/token-refresh` stays. A number written without a phone shape or a phone word right
before it passes too, so lists of sizes, ports or timings stay.

Dreams before this filter could write such values. Clean notes on the Dreams view runs a
one-time clean-up per agent, only when you or the EA after your yes press it
([DRM-22](protocol.md#152-dreams)). It takes out only values the revision history shows a dream
brought in, nothing else ever wrote and the agent has not written again since, leaves the agent's and your own values as they are and
counts them, and records one revision per changed file. It also names those values in place in
every earlier memory revision of the agent, all in one transaction with the clean-up's record
and audit, so no revision in Seti's database keeps them, and
the clean-up's own revision keeps the earlier text with the values already named: its Undo puts
back a dropped line without the value. Database backups made before the clean-up still hold the
old text until they rotate out, and so do the digests of earlier nights in the agent's
workspace (`dreams/<night>/digest.md`), which hold the transcript text each dream read. A value
a dream copied into memory had already reached the model provider, so rotate a secret you find
there.

## Inbox relays

Every inbox item the EA reads (an alert, a webhook, a Slack or GitHub event, an agent's message)
is untrusted text. Inbox relays are off until you turn them on in Settings, EA; the EA, agents and
mods cannot change the switch ([EA-19](protocol.md#14-the-assistant)). While on, the EA may send one
direct message per item to an agent the item is about, chosen from Seti's own fields: the item's
agent, the agent that wrote to the EA or one it named, the agent with the item's PR linked, or an
agent subscribed to the item's channel. Text in the item cannot add a recipient. Seti puts a fixed
frame before every relay telling the agent the message was not approved by you, refuses a relay
that copies eight words of the item, holds a code block or claims your approval, and caps relays at
two an hour for each agent and eight an hour in all. The audit log records each relay with its
item, agent and message, never the text. A relay that slips past these checks reaches one agent,
inside its own sandbox and permissions, marked as unapproved input. An agent may subscribe itself
to a channel at Seti control Full; it then receives relays of that channel's items as well as the
events themselves.

## Pass tasks on

Pass tasks on is off until you turn it on in Settings, EA; the EA, agents and mods cannot change
the switch, and the audit log records each change ([EA-25](protocol.md#14-the-assistant)). Off, the
EA asks before it gives work from an alert or an agent to an agent. On, an inbox report may send a
direct message to any agent or start one, as reports on a channel set to act already may, and the
EA's prompt tells it to pass work on without asking. The prompt keeps security, credentials,
access, permission approvals, irreversible or outward work, spending, anything for you personally
and work whose owner is unclear for your yes; that line is the model's judgement, measured in the
EA's simulation suite, not a check in Seti. A message the EA sends this way reaches one agent,
inside its own sandbox and permissions, and never posts to everyone.

## Third-party mod updates

A new version of a third-party mod never runs until you press Update on its card in Settings,
Mods (MOD-15). Seti reads a git install's branch or tag once a day and a folder install when you
press Check, pins what it read by its SHA-256 and keeps the running version until you decide, so
a force-push or a new commit on a tracked branch stays inert however long it waits. There is no
update delay: an upgrade turns a version that waited for its delay into one that waits for you,
notifies every device once and audits it as `system`.

- Only you apply or skip a version. The server refuses the EA, agents' Seti tools, mods and paired
  devices in the function that applies it (`requireUserConsent` in
  `server/src/mods/consent-guard.ts`). For an installed mod it audits refused attempts as
  `mod.update_refused`: the first from a caller in a minute gets its own row, and the count of the
  rest is written as one row from Seti when the minute ends or Seti stops. Agents, mods, devices
  and sessions are each counted by their own id; the EA, the local token and Cloudflare Access each
  share one count. A request for a mod that is not installed is refused without a row. The EA may
  read and tell you that a version waits.
- With Require passkey on, Update, Install, Uninstall, Developer mode, turning a third-party mod on
  and rolling back to a version that never ran need a browser session with a passkey check from
  the last five minutes, and the local token alone is refused. A browser on loopback signed in with
  the local token is refused them too: use the public hostname with your passkey.
  `pnpm mod dev <folder>` still loads a folder with the local token, since loading only stages it
  for your consent.
- That rule stops a stolen browser session, and it makes whoever holds the local token leave a
  trail in the audit log first. It does not stop that holder. An agent outside the sandbox runs as
  the Seti user, can read the local token, and can enroll a passkey of its own with it or with
  `seti setup-code`, sign in, confirm and act; each step is audited. Turning Require passkey off
  needs the same fresh passkey check, so the token alone cannot switch it off silently. Enrolling a
  passkey with the local token stays open, because it is how you get back in from the host after
  losing every passkey. Keep agents sandboxed; with Require passkey off the local token passes
  outright.
- Applying is audited as `mod.updated` and skipping as `mod.update_pending` with `skipped`, each
  with the version and its hash, never the package's files.
- Update, Skip, View diff and the changelog each send the package hash of the version the card
  shows. When a newer version was staged since, Seti refuses with "A newer version is waiting now"
  and the card reloads with it, so you never consent to a version you did not see.
- The card names what the new version asks for beyond the old one and lists every file it adds,
  removes or changes, with its sizes. View diff shows a file's changes, computed on the server from
  the two versions Seti stored and pinned by hash, never read from the folder or the repository
  again. Only you can read it: the EA, agents, mods and paired devices are refused, and the EA's
  mod list names the changed files without their contents, so third-party code never becomes model
  input. A diff is plain text with no colouring, and hidden or direction-changing characters
  (zero-width marks, bidirectional controls, tag characters, lone carriage returns) show as
  `<U+XXXX>` with a warning line, since hidden characters in code are a signal in themselves. A
  binary file shows only its sizes and SHA-256 hashes. Lines over 400 characters are broken after
  each `;`, `{` or `}` and then by length, so a minified file still fits; a diff of more than 3,000
  rows or 256 KB says it is too large to show and how much changed. The changelog is the author's
  claim, rendered with the README's Markdown rules (no HTML, images as links) and hidden characters
  marked the same way.
- A diff shows what changed, not whether it is safe. It cannot tell you what a large or minified
  change does, catch look-alike letters from another script, or vouch for the author; a version
  you cannot read with confidence is one to skip.
- Kept versions are versions that ran. A skipped version, one a newer version replaced while it
  waited and a package checked but not installed are dropped, never offered for roll back. Rolling
  back to a version that ran asks for a passkey check only when it reaches further than what runs;
  rolling back to one Seti does not know to have run always asks for it.
- Dev mods, which exist only under Developer mode from a folder you named, reload on every change
  that asks for nothing new, with the mod's grants. A dev folder an agent can write is unreviewed
  code with the mod's grants.

## Database shapes

`seti db shape` describes your database for testing migrations, without any of its data (RES-45).
Only you run it, on the host: no route serves it and neither the EA nor agents have a tool for it,
since it describes your data, however abstractly. It reads the database in one read-only snapshot,
writes one file readable only by the Seti user, and sends nothing anywhere; sharing the file is a
separate act of yours.

The file names Seti's own tables and columns, and gives row counts and shares rounded to two
significant figures, byte lengths, time formats without any time, number ranges as powers of ten
and the month it was taken. A value appears only in a column with at most 64 distinct values that
Seti fills from a fixed list, one a CHECK limits or one named like a kind, status, source or mode,
and only when it is a string literal in the installed Seti's code or schema and shaped like a word;
a literal that could be a host or address never passes, and literals that only tests, demos or
comments hold do not count. A name, handle, branch or title is never written, even when you chose
a common word such as `main` that the code also holds. Every other value is counted, never written, so a title, name, host,
path, message, token, id or timestamp cannot reach the file. JSON keys pass the same test, and
tables or columns a mod added are counted, not named.

What remains still says how you use Seti in outline, such as how many agents and messages you
keep and how long your messages run. Read the file before you share it; it is plain JSON.

## What is not protected

- Redaction knows secrets by shape and name, so a secret in a format it does not know reaches the
  transcript as printed.
- Scrub output starts off, and when on it is damage reduction, not a boundary: an agent that wants
  a secret can read it past the scrubber (Scrub output above).
- systemd 255's user manager cannot decrypt credentials, so the key files are plain files the Seti
  user can read, and Seti does not encrypt the database. An unsandboxed agent runs as that user and
  can read them. Full-disk encryption is the control for data at rest.
- Without bubblewrap, reminders run with only their Node lockdown between them and the network,
  which Seti logs once, and third-party mod logic has only Node's permission model, which Doctor
  and the consent screen say.
- A mod's view may leak what the mod hands it through WebRTC paths, DNS prefetch or a browser
  request no policy names, and a host granted to a mod is two-way. The consent screen says both.
- With Scripts on, an agent's HTML preview can still reach a STUN or TURN server the page names
  through WebRTC, which no page policy blocks yet. Scripts start off for each file.
- A rendered HTML share's page can reach the internet through WebRTC, and the CDNs it loads from
  see visitors' addresses (HTML share links above). Every new HTML link renders.
- A link with Follow file on publishes each change of its file that passes the secret scan,
  without a new act by you, including changes an agent makes (Links that follow their files).
- A share link's preview card that a chat app already fetched stays in that app's cache after the
  share is revoked or expires. Share views are counted with Cloudflare's country header and a
  clipped user agent.
- Proxy for an unsandboxed agent routes the traffic its processes send through the proxy
  variables; anything that ignores or unsets them goes direct (Seti's proxy outside the sandbox).
- An agent on Host network cannot bind a chosen TCP port, but it can bind UDP ports and it
  connects to what this machine's network reaches: services on loopback by TCP, where Seti's API
  needs a token it lacks and the EA's TCP port answers only its token-less health, PostgreSQL
  over TCP takes it in without a password where `pg_hba.conf` trusts local TCP, and Redis over
  TCP takes it in unless Redis requires a password; the local
  network and any host for traffic that skips its proxy; the cloud metadata address and this
  machine's cloud identity; abstract Unix sockets on kernels before Linux 6.12; other agents' TCP
  services on loopback. It cannot reach the database or Redis Unix sockets, Seti's tokens and key
  files, its SSH keys or another agent's credentials.
  `seti doctor` names an answering metadata address and PostgreSQL or Redis on loopback TCP while
  any agent has Host network.
- A shell opened outside an agent, or for an unsandboxed agent, is the Seti user's own login shell
  with its profile and rc files. A program in any terminal may write the clipboard with OSC 52;
  Seti never answers a clipboard read.
- The shell guard lets a sandboxed agent delete inside its private home by path. A symlink made in
  the same command, or one a glob matches, can lead that delete into a host folder mounted
  writable in its sandbox, which the agent can already write by other means.
- Claude Code plugins run their author's code as the Seti user in the terminal and in every agent
  that loads them, with that agent's access. A sandboxed Claude Code agent reads the folder of each
  local marketplace your user settings turn a plugin on from, read-only, so keep nothing private in
  those folders. Seti never shows agents a marketplace folder any agent can write, since one agent
  could then put code into every other; with an agent on home access, that is every top-level
  home folder.
- Review rules for one tool trust the server's own annotations to list its other writing tools; a
  rule for the whole server does not depend on them.
- Seti writes to a GitHub PR in one case: the preview label, while the PR previews mod is on.
- A process an agent starts can write to a connection's hosts other than GitHub's with the
  connection's value, as the agent's own command can (Writes from processes an agent starts).
- An unsandboxed agent can write its folders' settings like any other file; asking before a
  command that is not read-only, and before an edit of those files, is the only guard there.
- Claude Code applies a mid-session change of a folder's settings unless a hook blocks it; Seti's
  sandboxed sessions block it, and Seti cannot test that against every Claude Code release.
- With Docker on, an agent's containers share the host's kernel, run without an AppArmor
  profile, and its engine holds capabilities inside its own user namespace (Docker for one
  agent).

The public demo runs with a separate entry point and threat model; see [Public demo](demo.md).

## Key custody

Keep two files off the host, in a password manager:

- `~/.seti/credentials/secret-key`. Backups do not contain it, and a restored database needs it to
  open stored tokens and webhook secrets. Without it, set the tokens and rotate the webhooks again.
- The backup private key from `backup keygen`. The host holds only the public key, so it cannot
  read its own backups.

The backup folder is an ordinary setting: you change it in Settings, Storage, and the EA changes
it only on your yes. Because every backup is encrypted to your key, a folder on a shared or remote
disk exposes backup sizes and times, never contents. Seti refuses a folder inside the folders it
cleans up itself, so a clean or the trash never removes a backup, and its rotation deletes only its
own `seti-<time>.pgdump.enc` files in the current folder. Each run records its folder, file name,
size or failure reason, and the audit log records each change of folder with both paths; none of
them holds a backup's contents or a credential.

## Rotating

- A local token: write a new value to its file
  (`head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n'`), then restart `seti.service`,
  and `seti-ea.service` for the EA's token. Browsers sign in again.
- A provider key or the tunnel token: replace its file and restart the unit that loads it. The
  EA's provider key saved in Settings, EA: type the new one in its Key box and Save.
- A Claude token: set it again in Settings, Credentials. A GitHub token: set it again in its
  credential in Settings, Credentials. A GitHub App key: generate a new one in the App's settings
  on GitHub, set the App again in its credential, then delete the old key on GitHub. A connection's
  value: set it again in Settings, Connections.
- A webhook secret: Rotate in Settings, Channels; the old secret stops working at once.
- The secret store key: replace the file, then set every token and rotate every webhook again.
  Seti does not re-seal old values. It makes a new push key pair, so turn Push on again on each
  device in Settings, Notifications.

## Rolling back past the secret store

Versions before the key files kept keys in `~/.seti/*.env` and webhook secrets in the clear.
`migrate-secrets.sh` backed the originals up to `~/.seti/pre-credentials-<time>/`. To go back:
stop `seti.service`, unseal the webhook secrets, restore the files, then deploy the older commit.

```sh
systemctl --user stop seti.service
systemd-run --user --wait --pipe -p WorkingDirectory="$HOME/seti/current" \
  -p LoadCredential=secret-key:"$HOME/.seti/credentials/secret-key" \
  -p EnvironmentFile="$HOME/.seti/seti.env" \
  "$(command -v pnpm)" --filter @seti/server secrets unseal-channels
deploy/migrate-secrets.sh --rollback ~/.seti/pre-credentials-<time>
```
