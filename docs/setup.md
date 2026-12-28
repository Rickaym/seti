# Installing Seti

TLDR: on Linux, run the installer of the latest release. It downloads the release archive, checks
it against its `SHA256SUMS`, installs what the machine is missing (asking before anything that
needs sudo), writes Seti's settings and secrets, runs it as a systemd user service on
`127.0.0.1:3006`, and puts the `seti` command on your PATH. Open `http://seti.localhost:3006` and
sign in with the token in `~/.seti/credentials/local-token-user`. Later, `seti upgrade` moves it
to a new release and `seti rollback` goes back.

```sh
curl -fsSL https://github.com/rickaym/seti/releases/latest/download/install.sh | bash
```

## Quickstart

1. Run the installer as the user Seti should run as (not root). The command above fetches the
   installer attached to the latest release, so the script you run is the released one. To pin a
   version, take that release's installer and name the version:

   ```sh
   curl -fsSL https://github.com/rickaym/seti/releases/download/v0.1.0/install.sh | bash -s -- --version 0.1.0
   ```

   The address on the main branch,
   `https://raw.githubusercontent.com/rickaym/seti/main/scripts/install.sh`, runs the same
   installer and also installs the latest release.

2. When it finishes, open a new shell so it finds the tools the installer added to `~/.local/bin`
   and nvm, then log in to Claude Code (`claude`, then `/login`) and to GitHub (`gh auth login`).
   Agents use your Claude login; Seti lists and watches your PRs, in any repo, with your `gh`
   login.
3. Open `http://seti.localhost:3006`. From another machine, forward the port first:
   `ssh -L 3006:127.0.0.1:3006 <host>`.
4. Sign in with the local token: `cat ~/.seti/credentials/local-token-user` and paste it. The
   browser keeps an HttpOnly session cookie for 30 days.
5. In Settings, check the Claude login under Runtimes and the sandbox under Sandbox. An agent
   starts in a fresh root of its own under `~/.seti/agents` and clones the repos it needs into
   its working folder there, so there is no repo or directory to pick first.

Pass options after `bash -s --`:

```sh
curl -fsSL https://github.com/rickaym/seti/releases/latest/download/install.sh | bash -s -- --yes --with-ea
```

| Option                 | What it does                                                           |
| ---------------------- | ---------------------------------------------------------------------- |
| `--version <x.y.z>`    | Installs that release instead of the latest                            |
| `--channel main`       | Clones the main branch and builds it on the machine, for developers    |
| `--yes`                | Accepts every default without asking, for scripts and CI               |
| `--dir <path>`         | Where Seti lives; `~/seti` by default                                  |
| `--ref <ref>`          | With `--channel main`: the branch or tag to clone; `main` by default   |
| `--database-url <url>` | Uses an existing PostgreSQL database instead of installing one         |
| `--port <port>`        | Listens on another port at `127.0.0.1`, and points the EA at it        |
| `--service`            | Installs and starts the systemd units without asking                   |
| `--no-service`         | Installs no units; run Seti with `scripts/start.sh`                    |
| `--with-ea`            | Also sets up the Executive Assistant; asks for its keys unless `--yes` |
| `--with-redis`         | Also sets up Seti's own Redis (Linux, sudo)                            |
| `--split-node`         | Runs agents in a separate node unit (see Separate node below)          |
| `--no-system`          | Never runs sudo; stops with the command to run when a package is due   |
| `--download-only`      | With `--version`: downloads, verifies and unpacks it, then stops       |
| `--dry-run`            | Prints what the installer would do, then stops                         |

The installer prints its plan and asks once before it starts; `--yes` or a run without a terminal
takes yes. `NO_COLOR` turns colour off. It runs only from its last line, so a download cut short
runs nothing, and it uses sudo only to install system packages, set up the bwrap AppArmor profile
and turn on lingering, each after asking.

A release install lives in `~/seti`: each release unpacks into `~/seti/releases/seti-<version>`,
`~/seti/current` links the one that runs, and the units run `~/seti/current`. The archive carries
the server, the built UI, the bundled mods, the EA, the deploy units and the docs; the installer
installs the production dependencies its lockfile pins, so nothing builds on the machine. When
`gh` is installed and signed in, the installer also checks the archive's build attestation, which
proves the release workflow of this repository built it. One line says which it checked:
`Verified by checksum and build attestation`, or `Verified by checksum only` with the reason, such
as `gh is not signed in (gh auth login)`. `seti upgrade` prints the same line for each release it
fetches. To check one yourself:

```sh
sha256sum --check SHA256SUMS
gh attestation verify seti-0.1.0.tar.gz --repo rickaym/seti
```

The installer prints each warning with its fix as it goes and lists them again in its closing
lines, after the doctor's report, whose count lists the problems and warnings it counted.

The installer is idempotent. Run it again to repair an install: it keeps every secret and setting
that exists, adds what is missing, and restarts the service. On a release install it first moves
to the latest release, or to `--version`, with `seti upgrade`. A clone in `~/seti` stays a clone:
the installer repairs it and builds it as before.

### First sign-in on a headless server

A server without a browser is opened from your own machine, in one of two ways.

- Forward the port over SSH (`ssh -L 3006:127.0.0.1:3006 <host>`), open
  `http://seti.localhost:3006` and sign in with the local token, which `cat` prints on the host.
- Give Seti an https name: put a [reverse proxy](#reverse-proxy) in front of it, add
  `SETI_PUBLIC_URL=https://seti.example.com` to `~/.seti/seti.env` and run
  `systemctl --user restart seti.service`. Open that address and choose Setup code. In an SSH
  session on the host, run `seti setup-code` (it works from any folder, with the install's own
  Node and settings) and enter the code it prints within 15 minutes. The browser then creates a
  passkey for that name, and the passkey signs you in from then on.

The sign-in page names the command for the install it runs on: `seti setup-code` on a release
install, and `pnpm setup-code`, run in the clone, on a clone. A code works once; make another when
it expires. Passkeys need a certificate every device you use trusts: a public certificate, such as
Let's Encrypt's with a DNS challenge for a name only your private network resolves, or a private
CA installed on each device. Run `seti setup-code` yourself rather than through an agent: a code
in an agent's transcript signs in whoever reads it first.

An agent can install Seti on another machine over SSH, but it cannot sign in to that Seti, since
its API takes the local token or a passkey, and both are yours. The new install's settings, its
security settings, credentials, connections, MCP servers and plugins included, are yours to make in
its Settings. That is by design: whoever drives a Seti's API can run commands as its user.

## The seti command

| Command                          | What it does                                                    |
| -------------------------------- | --------------------------------------------------------------- |
| `seti version`                   | The version and commit Seti runs                                |
| `seti status`                    | The version, the state of each service and whether Seti answers |
| `seti upgrade --check`           | The installed and latest release and the upgrade notes between  |
| `seti upgrade`                   | Moves to the latest release (see Upgrading)                     |
| `seti upgrade --version <x.y.z>` | Moves to that release, newer or older                           |
| `seti rollback`                  | Goes back to the release that ran before                        |
| `seti doctor`                    | Checks the install and says what to fix                         |
| `seti setup-code`                | Prints a one-time code that enrolls a passkey, from any folder  |
| `seti roots <command>`           | Moves agents made before roots into one root each (see Server)  |
| `seti logs`                      | Follows the logs of Seti's services                             |
| `seti db shape [--out <file>]`   | Describes the database without its data (see Database shape)    |

## Requirements

| Platform                     | Support                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Ubuntu 24.04 (x86_64)        | Reference platform. The installer sets up everything with apt, and CI runs it there         |
| Other apt-based Linux, arm64 | Expected to work, not tested: the installer uses the distribution's packages and PostgreSQL |
| Other Linux with systemd     | Install the packages below with your package manager, then run the installer                |
| macOS                        | Not supported. No sandbox and no memory caps, so agents run as you; no service unit         |
| Windows                      | Not supported. WSL 2 with systemd enabled may behave like Linux                             |

On macOS the installer still uses Homebrew for PostgreSQL, sets `SETI_DATABASE_URL` to its `/tmp`
socket, and leaves you to run `scripts/start.sh`. The sandbox needs bubblewrap and the memory caps
need systemd, both Linux-only, so agents can only run with the sandbox turned off in Settings,
Sandbox: as your user, with your files and credentials.

[Supported providers](providers.md) lists the accounts, keys and services each part of Seti works
with, and what a provider Seti does not support gets.

What Seti needs, and what the installer does about each:

| Component                                              | Why                                                      | Installer                                       |
| ------------------------------------------------------ | -------------------------------------------------------- | ----------------------------------------------- |
| Node.js 24 and pnpm                                    | Runs the server and builds the UI                        | Uses Node 24 on PATH, else installs it with nvm |
| PostgreSQL 16                                          | All state; Seti creates and migrates its database        | apt package, role for your user, peer auth      |
| bubblewrap, socat, util-linux, openssl, openssh-client | The agent sandbox, its egress proxy and SSH for agents   | apt packages, AppArmor profile for bwrap        |
| build-essential, python3                               | Compiles node-pty when no prebuilt binary fits           | apt packages                                    |
| systemd user manager                                   | Runs Seti as a service and caps agents' memory           | Units in `~/.config/systemd/user`, lingering    |
| Claude Code                                            | Signing in; Seti runs the Agent SDK's own binary         | Installs the CLI into `~/.local/bin`            |
| gh, jq, ripgrep, fd-find (optional)                    | PR watching; faster agents                               | apt packages when available                     |
| libnss3-tools (optional)                               | Browsers in the sandbox trust the egress proxy           | apt package when available                      |
| poppler-utils, ffmpeg, resvg, LibreOffice (optional)   | Share link previews of PDFs, media, SVG and Office files | apt packages, after asking                      |
| uv (optional)                                          | The Executive Assistant and `pnpm check`                 | With `--with-ea`                                |
| Redis (optional)                                       | Shared cache; Seti works without it                      | With `--with-redis`                             |

LibreOffice means its headless packages, `libreoffice-writer-nogui`, `libreoffice-calc-nogui` and
`libreoffice-impress-nogui`. Where apt has no `resvg`, as on Ubuntu 24.04, `librsvg2-bin` renders SVG
instead. Without these tools a share link still works and shows the file's source or a download.

## What runs where

Seti runs as your user. `seti.service` starts `scripts/start.sh`, which runs the server from
`~/seti/current` (or the clone) with the settings in `~/.seti/seti.env`; systemd passes the secrets
from `~/.seti/credentials` with `LoadCredential=`, so none reaches an environment variable. Seti
listens on `127.0.0.1` only. Logs are in `journalctl --user -u seti.service`; a request that ends in
a server error is logged with its method, route, status and error, never its body, query or headers.

The installer writes its units from `deploy/seti.service` and `deploy/seti-ea.service`, with the
install's path, your Node and a marker line. It never replaces a unit file that lacks the marker, so
a hand-made unit stays as it is. Without systemd (macOS, containers), run Seti in the foreground:

```sh
~/seti/scripts/start.sh
```

Outside systemd, Seti reads its secrets from `~/.seti/credentials` (or `SETI_CREDENTIALS_DIR`)
itself. A production run never creates a secret; the installer does.

## Signing in

On loopback (`seti.localhost`, `localhost`, `127.0.0.1`) the local token always works, so it is
the way back in. On the public hostname (`SETI_PUBLIC_URL`) Seti takes a passkey session, or a
Cloudflare Access login it verifies itself when Access guards the hostname (API-9 in
[the protocol](protocol.md#19-client-contract)). Add passkeys in Settings, Sign-in from a browser
that is already signed in; `seti setup-code` on the host prints a one-time code that enrolls the
first passkey from anywhere. Turning Require passkey off asks for a fresh passkey check, and the
local token alone cannot do it; if you lost every passkey, enroll a new one with `seti setup-code`,
sign in with it and turn the setting off.

Scripts send the token with curl's `-K`, so it stays out of the process list:

```sh
curl -s -K <(printf 'header = "Authorization: Bearer %s"\n' "$(cat ~/.seti/credentials/local-token-user)") \
  http://127.0.0.1:3006/api/system
```

To sign every browser out, rotate the token: see [Security](security.md#rotating).

## Sharing to Seti from a phone

On Android, Seti appears in other apps' share menus once the Seti app is paired, or once Seti is
installed as a web app from Chrome (Install app); a web app installed before share support must be
removed and installed again. A share opens Seti's Share page with the files as attachments and any
text in the message box; pick an agent, or New agent, and Send. The share stays in the browser's
cache on the phone until you send it, under the limits of Attach: 25 MB a file, 20 files and 50 MB
a message. iOS has no web share targets, so on an iPhone save the file to Files and use Attach.

## Exposing Seti remotely

Seti listens on loopback by default, and that is the safest setup. Anyone who can drive its API
can run commands as your user, so expose it only through one of these, never by setting
`SETI_HOST=0.0.0.0` on an open network.

| Option                     | Who gets in                                 | Setup                                                  |
| -------------------------- | ------------------------------------------- | ------------------------------------------------------ |
| SSH port forward           | Anyone with SSH access to the host          | `ssh -L 3006:127.0.0.1:3006 <host>`; nothing to set    |
| Reverse proxy with TLS     | Only your passkeys                          | `SETI_PUBLIC_URL` and a proxy such as Caddy or nginx   |
| Cloudflare Tunnel + Access | Identities Access admits, and your passkeys | `SETI_PUBLIC_URL` and the Access settings, cloudflared |
| Private network with https | Devices on that network, and your passkeys  | `SETI_PUBLIC_URL` on its name, as for a reverse proxy  |

### Reverse proxy

Run the proxy on the same host, terminate TLS there, forward to `127.0.0.1:3006` with the original
`Host` header, and pass WebSocket upgrades (agent terminals use them). Then tell Seti its public
origin in `~/.seti/seti.env` and restart it:

```sh
SETI_PUBLIC_URL=https://seti.example.com
```

Without the Access settings, Seti admits only passkey sessions on that hostname: enroll the first
passkey with the code `seti setup-code` prints (see
[First sign-in on a headless server](#first-sign-in-on-a-headless-server)), or from a loopback
browser in Settings, Sign-in.
The session cookie is `Secure` and `__Host-` prefixed, writes must come from that origin, and
responses carry HSTS. The URL must be https on a dotted hostname without a port, not a loopback
name, and passkeys need a name rather than an IP address. Every other `Host` is still refused. Seti does not check that the name resolves
on the internet, so a private network's https name, such as a tailnet's, works the same way when
every device you use trusts its certificate; webhooks and share links then need
[separate public hostnames](#separate-public-hostnames). Caddy needs only this:

```text
seti.example.com {
  reverse_proxy 127.0.0.1:3006
}
```

With nginx, keep `Host` and the upgrade headers:

```text
location / {
  proxy_pass http://127.0.0.1:3006;
  proxy_set_header Host $host;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_read_timeout 1h;
  client_max_body_size 60m;
}
```

Your passkeys are then the only thing between the internet and your shell. Use a proxy you trust,
and add the proxy's own authentication (mTLS, or an identity-aware proxy) on top when you can.
Paired phones and webhooks need nothing extra behind a proxy.

An attached file uploads as one request of at most 25 MB. Seti gives an upload 30 minutes while
bytes keep arriving and gives it up after 60 seconds without any. The proxy must accept a body of
that size and must not end a request that is still sending: Caddy sets neither limit, nginx needs
the `client_max_body_size` line above, and a proxy with a timeout for the whole request needs it
long enough for a slow phone link. The reply box refuses a larger file before sending it, and
when a proxy refuses or cuts an upload it says so on the file.

Seti sets `Cache-Control` on what it serves: the page, `sw.js` and the manifest revalidate on every
load, and the hashed files under `/assets/` keep for a year. The proxy must pass these headers on
and cache nothing itself; Caddy and nginx cache nothing unless told to. A proxy cache in front of
`/` or `/sw.js` keeps browsers and installed apps on an old build after an upgrade.

### Cloudflare Tunnel and Access

1. Create a Cloudflare Tunnel with a public hostname pointing at `http://127.0.0.1:3006`. Leave the
   HTTP Host Header empty and add no wildcard hostname.
2. Add a self-hosted Access application for that hostname that allows only you.
3. Write the tunnel token to `~/.seti/credentials/tunnel-token`, and set `SETI_PUBLIC_URL`,
   `SETI_ACCESS_TEAM`, `SETI_ACCESS_AUD` and `SETI_ACCESS_EMAILS` in `~/.seti/seti.env`.
4. Install `cloudflared` to `~/.local/bin`, then the unit, and restart Seti:

```sh
install -m 644 ~/seti/deploy/cloudflared.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user restart seti.service
systemctl --user enable --now cloudflared.service
```

Seti refuses to start with half the Access settings, and it refuses requests that come through
Cloudflare on any other hostname but a public address
([Separate public hostnames](#separate-public-hostnames)). Then sign in through Access, open Settings, Sign-in, add a
passkey and turn on Require passkey: from then on the public hostname needs a passkey session as
well.

Notification channels (Settings, Channels) receive webhooks at `/hooks/<id>`, which Seti verifies
by signature instead of Access. Add a second self-hosted Access application for the same hostname
with path `hooks/` and a Bypass policy that includes Everyone; Access applies the most specific
path, so everything else still needs the login. If Bot Fight Mode or a WAF rule challenges the
zone, skip it for `/hooks/` too.

Share links (Settings, Sharing) open at `/share/<token>` for anyone who has one. To let them past
Access, add a Bypass application the same way with path `share/`; Seti itself lets through only a
GET or HEAD of a share's page or download, and every other path under `/share/` still needs the
login. Skip Bot Fight Mode or WAF challenges for `/share/` as for `/hooks/`. An HTML file's link
renders it as a page, its scripts running in the visitor's browser in a sandboxed frame isolated
from Seti; the page can still reach the internet through WebRTC
([security](security.md#html-share-links)). The proxy must pass Seti's `Content-Security-Policy`
header and the visitor's `Sec-Fetch-Dest` header unchanged.

### Separate public hostnames

Share links and webhooks can each have a hostname of their own, for a Seti whose own hostname is
private, such as one reachable only on a VPN:

1. In the tunnel (or proxy), add a public hostname per surface, such as `share.example.com` and
   `hooks.example.com`, with the service `http://127.0.0.1:3006`. Leave the HTTP Host Header
   empty, so Seti sees the hostname the visitor used. A path rule, `share/*` or `hooks/*`, keeps
   the rest at the edge.
2. Put no Access application in front of these hostnames, and skip Bot Fight Mode or WAF
   challenges for them.
3. Type each address in Seti: Settings, Sharing, Public address for share links, and Settings,
   Channels, Webhook address for webhooks, such as `https://share.example.com`.

On these hostnames Seti answers only a share's public paths, or only `POST /hooks/<id>`, and a
bare 404 for everything else: no app, no sign-in and no cookie. New links and each webhook's URL
use the address; links made before keep their old hostname and still open there, and the same
link with the hostname swapped opens on the new one. A tunnel entry that rewrites the Host header
to Seti's own hostname still works for webhooks, but not for share links, whose pages name their
images and frame on the hostname Seti sees.

The phone app cannot pass Access, so with the app in use add Bypass applications the same way for
`api/devices/pair`, `api/widget/` and `.well-known/assetlinks.json`; Seti still refuses them
without a pairing code or device proof. `assetlinks.json` names the official app with no setup.
Only an app you build and sign yourself needs its package and certificate, under Self-built app in
Settings, Sign-in (or `SETI_ANDROID_PACKAGE` and `SETI_ANDROID_CERT_SHA256`).

## Configuration

Settings, JSON shows every setting Seti keeps in its database as one JSON document, the same
values the other settings pages show: search it, copy a section or export the whole document.
Secrets appear only as `set` or `not set`, and the page only reads; each setting changes on its
own page. `GET /api/settings-doc` serves the document and `GET /api/settings-doc/schema` its
JSON Schema; `GET /api/settings-doc/agents/<id>` and `GET /api/settings-doc/workspaces/<id>` give
one agent's or one workspace's own settings, with schemas under `/schema/agent` and
`/schema/workspace`.

Each section shows how many of its settings differ from their default, and Modified shows only
those. Open as JSON, in the header of each settings page, opens the JSON page at that page's
section. `GET /api/settings-doc/defaults` serves every setting's default, and
`GET /api/settings-doc?only=modified` only what differs from it, as a merge patch onto the
defaults.

Edit, on the JSON page, opens the plain settings in an editor that completes keys and values
from the schema. Save shows every change, old value above new, before anything applies; a change
with a consequence, such as deleting archived agents, asks you to confirm it. A save is one entry
in the page's History, and Undo or Revert there sets it all back. Reset on a section sets one
setting back to its default. Security settings and secrets stay read only here and change on
their own pages; every setting stays editable on its own page, on a phone too.
`PATCH /api/settings-doc` takes `{base_revision, patch, expect, confirm}`, where `patch` is a JSON
merge patch of the document: `null` removes an item from a list keyed by name and sets any other
setting to `null`.

Settings Seti reads at start live in `~/.seti/seti.env` (one `NAME=value` per line) and secrets in
`~/.seti/credentials`, one owner-only file each. Restart Seti after a change:
`systemctl --user restart seti.service`. `seti doctor` reads the same file and reports a value
Seti would refuse.

### Server

| Variable                                           | Default                      | Purpose                                                            |
| -------------------------------------------------- | ---------------------------- | ------------------------------------------------------------------ |
| `SETI_HOME`                                        | `~/.seti`                    | Seti's data directory                                              |
| `SETI_CREDENTIALS_DIR`                             | `SETI_HOME/credentials`      | Secrets outside systemd; under systemd, `LoadCredential=` wins     |
| `SETI_DATABASE_URL`                                | `seti` on the local socket   | PostgreSQL database as a libpq URL                                 |
| `SETI_REDIS_URL`                                   | `/run/seti-redis/redis.sock` | Redis socket or `redis://` URL; `off` runs without Redis           |
| `SETI_HOST`, `SETI_PORT`                           | `127.0.0.1`, `3006`          | Listen address                                                     |
| `SETI_PUBLIC_URL`                                  | unset                        | Public origin, such as `https://seti.example.com`                  |
| `SETI_DOCKER_SOCKET`                               | `/var/run/docker.sock`       | Docker socket Storage reads; `off` for none                        |
| `SETI_ACCESS_TEAM`, `SETI_ACCESS_AUD`              | unset                        | Access team domain and application audience tag                    |
| `SETI_ACCESS_EMAILS`                               | unset                        | Access identities allowed in; unset allows all Access admits       |
| `SETI_AUTH_IDLE_DAYS`, `SETI_AUTH_MAX_DAYS`        | `7`, `30`                    | Passkey session idle and absolute limits                           |
| `SETI_ANDROID_PACKAGE`, `SETI_ANDROID_CERT_SHA256` | unset                        | A self-built Android app to trust until Settings sets one          |
| `SETI_CLAUDE_HOME`, `SETI_CLAUDE_BIN`              | `~/.claude`, see below       | Claude Code config, and the binary sessions run                    |
| `SETI_AGENTS_ROOT`                                 | `SETI_HOME/agents`           | Where each new agent gets its root; set it before the first agent  |
| `SETI_SCRATCH_ROOT`                                | `~/work`                     | The folders of agents made before agents had a root                |
| `SETI_SOURCE_DIR`                                  | the clone Seti runs from     | The checkout whose git history What's new reads                    |
| `SETI_UPDATE_CHECK`                                | on                           | `off` stops What's new asking for a newer Seti, clone or release   |
| `SETI_SESSION_IDLE_MINUTES`                        | `15`                         | How long an idle agent's process stays open                        |
| `SETI_NODE`                                        | unset                        | `split` runs agents in a separate node process (`start-node`)      |
| `SETI_ELASTIC_SCOPES`                              | unset                        | `1` rebalances CPU and memory shares every five seconds            |
| `SETI_MEMORY_SCOPES`                               | on                           | `off` runs agents without systemd memory and CPU caps              |
| `SETI_AUDIT_RETENTION_DAYS`                        | `365`                        | Days the audit log keeps events                                    |
| `SETI_TASK_RETENTION_DAYS`                         | unset                        | Days idle before a task is deleted; unset keeps all                |
| `SETI_POLLER_WORKERS`                              | `2`                          | Worker threads for poller scripts, 1 to 3                          |
| `SETI_MOD_WORKERS`                                 | `1`                          | Locked-down processes for third-party mod logic, 1 to 3            |
| `SETI_BACKUP_PUBLIC_KEY`                           | unset                        | Key backups are encrypted to; unset turns backups off              |
| `SETI_BACKUP_KEEP`, `SETI_BACKUP_INTERVAL_HOURS`   | `14`, `24`                   | Backups kept and hours between them                                |
| `SETI_EA_URL`                                      | `http://127.0.0.1:3007`      | The EA's TCP health, which `seti doctor` reads without a token     |
| `SETI_EA_ENV`                                      | `SETI_HOME/ea.env`           | Env file Seti reads `OPENAI_API_KEY` from, as a fallback           |
| `SETI_EA_SOCKET`                                   | `SETI_HOME/run/ea.sock`      | The EA's socket, where `/api/ea` and the provider go               |
| `OPENAI_API_KEY`                                   | unset                        | Embeddings for search when Settings holds no endpoint              |
| `SETI_WEATHER_URL`                                 | Open-Meteo                   | Weather mod's forecast, on api.open-meteo.com; `off` disables      |
| `SETI_MCP_REGISTRY_URL`                            | MCP Registry                 | Where Add server searches, registry.modelcontextprotocol.io        |
| `SETI_SAFE_MODE`                                   | unset                        | `1` keeps every third-party mod off, whatever Settings, Mods says  |
| `SETI_ANALYTICS`                                   | unset                        | `off` keeps usage analytics off, whatever Settings, Analytics says |
| `NODE_ENV`                                         | unset                        | `development` makes a run create its own secrets (see below)       |
| `SETI_DEV_CREDENTIALS_DIR`                         | `SETI_HOME/dev-credentials`  | Secrets of a development or test run                               |
| `SETI_TEST_MODS`                                   | unset                        | `1` loads the mods Seti's own tests use, in a development run      |
| `SETI_RICH_STATUS_DEMO`                            | unset                        | `1` puts a made-up day in place of Rich status's Wispr Flow        |

`SETI_CLAUDE_BIN` defaults to a working `claude` on PATH, else the binary the Agent SDK ships.
`SETI_AGENTS_ROOT` may name a folder on another disk. Each agent's root, `<SETI_AGENTS_ROOT>/<id>`,
holds its working folder, home, `/tmp`, workspace and sandbox state, so put it on a disk with room
for clones and dependencies. Keep its path short: the agent's proxy and ssh-agent sockets live in
the root, and a Unix socket path takes at most 107 bytes, so Seti refuses to start an agent when
the root is too deep. Keep it outside `/tmp`, where the sandbox links `/tmp` into each root. An
agent keeps the root it was made with; changing the variable later leaves existing agents behind.

Agents made before roots existed move into one by themselves, at Storage's nightly clean while they
are idle, as long as the automatic clean is on: first one agent, then, once that agent ran a turn
that carried on its session, up to three a night. A move only renames, so an agent whose folders lie
on another disk or mount than `SETI_AGENTS_ROOT` stays where it is; Settings, Storage marks each
such agent "Old layout" and its hint says whether and when it moves, or why it stays. Each old
folder is left as a symlink to its new place until the agent is archived or deleted. The audit log
has every move, refusal and failure with its paths; a failed move takes all its changes back.

To move agents yourself instead of waiting for the nightly clean, use `seti roots` while Seti runs:

```sh
seti roots plan [<agent id>]   # dry run: what each move renames, with sizes, or why it waits
seti roots move <agent id>     # move one idle agent now
seti roots verify <agent id>   # check a moved agent without running a turn
seti roots move-all            # move and verify every ready agent of a verified kind, stopping at the first failure
seti roots undo <agent id>     # take one agent's move back to its old folders
```

Each move has a kind, such as `nested cwd` or `linked worktree + unsandboxed`, shown by
`seti roots plan`. The nightly clean moves only `sandboxed scratch` agents. `move-all` takes only
agents of a kind that a move made by this version passed `verify` for, so move and verify one agent
of each kind by hand first; it verifies each agent right after its move, and takes back and stops
at the first that fails. `seti roots move --help` prints the checklist to follow before moving
agents by hand. A moved agent's sandbox keeps its old paths working through links, so venvs and
tools that name an old path run.

An agent with Docker on moves as the `own Docker` kind. Its engine's storage moves with its home,
and `seti roots plan <id>` reads every container and bind volume from that storage and lists each
with the paths it binds: kept through the links at the old paths, or "needs recreating" when it
binds the old home itself or a folder above a moved one. Stop its running containers first; the
move stops an idle engine and keeps its storage. A move whose containers need recreating, or
whose engine records Seti cannot read (the plan counts the unreadable entries), needs
`seti roots move <id> --recreate-containers`, and the agent makes those containers again
afterwards; Seti never removes a container, volume or image. Verify proves that each bound path
is the file or folder it was, then starts the engine on the moved storage, lists its containers
and stops it, starting none. When a container would start with the engine by its restart policy,
verify does not start the engine and that check fails; `move-all` holds such an agent and one
whose containers need recreating, so move and check them by hand.

An agent whose session Seti moved into the folder of its new working directory, when its
working directory changed to a subfolder, moves as the `relocated session` kind: the session's
project folder moves to the slug of the new working directory, and verify checks that the next
turn finds the session there and starts in that directory.

Before each move Seti writes a manifest of the agent's old layout to
`SETI_HOME/root-moves/<id>.json`. A move a stop cut off is taken back when Seti starts again; an
agent whose move could not be taken back waits in Needs you until `seti roots undo` puts it back.
For a backup that lets you restore an agent by hand, copy its work folder in `SETI_SCRATCH_ROOT`,
`SETI_HOME/workspace/<id>`, `SETI_HOME/sandbox/<id>`, its Claude Code project folders in
`~/.claude/projects` and a dump of Seti's database, with `cp -a` or `tar`, which keep symlinks as
they are. A moved root's `/tmp` and caches stay as they are for 14 days, and Storage says until
when on the agent's row. The night before that ends, the nightly clean records each `/tmp` entry
the next night will remove (entries nobody touched for two days); from then on it treats the root
as any other.
Without `SETI_DATABASE_URL`, a `SETI_HOME` other than `~/.seti` gets its own database, named after
the directory, so a scratch instance never shares the live one.

The memory cap of an agent has no environment variable: it follows the host (`mem_cap` in
[Appendix A](protocol.md#appendix-a-reference-constants)) until you save one in Settings,
Resources. A larger cap means fewer `tsc` runs stopped at it and more risk when several agents
peak together. [Implementation](implementation.md#reference-values) lists the other protocol
values an install can change.

### Secrets

| File in `~/.seti/credentials`                         | Used by        | Made by                      |
| ----------------------------------------------------- | -------------- | ---------------------------- |
| `secret-key`                                          | Seti           | The installer                |
| `local-token-user`                                    | Seti, browsers | The installer                |
| `local-token-ea`                                      | Seti, the EA   | The installer                |
| `openai-api-key`                                      | Seti, the EA   | You (optional)               |
| `ea-llm-api-key`                                      | The EA         | You (optional, endpoint)     |
| `deepgram-api-key`, `elevenlabs-api-key`              | The EA         | You (optional, voice)        |
| `cloudflare-turn-key-id`, `cloudflare-turn-api-token` | The EA         | You (optional, remote calls) |
| `tunnel-token`                                        | `cloudflared`  | You (optional)               |

An empty file means unset; systemd needs every file a unit loads to exist, so the installer creates
the optional ones empty. Keep `secret-key` in a password manager: tokens set in the UI are sealed
with it, and backups do not contain it. [Security](security.md) covers rotation.

### Executive Assistant

The EA reads its key files first, then its environment, then `SETI_EA_ENV`
(`~/.seti/ea.env`). A provider saved in Settings, EA wins over all three for the model settings:
`EA_MODEL`, `EA_TEXT_MODEL`, `EA_THINK_MODEL`, `EA_REASONING_EFFORT`, `EA_THINK_EFFORT`,
`EA_LLM_API`, `EA_LLM_BASE_URL` and the model's key
([The provider in Settings](#the-provider-in-settings)).

| Variable                                              | Default                   | Purpose                                                    |
| ----------------------------------------------------- | ------------------------- | ---------------------------------------------------------- |
| `OPENAI_API_KEY`                                      | unset                     | Chat and the voice model; credential `openai-api-key`      |
| `DEEPGRAM_API_KEY`, `ELEVENLABS_API_KEY`              | unset                     | Speech to text and text to speech for calls                |
| `CLOUDFLARE_TURN_KEY_ID`, `CLOUDFLARE_TURN_API_TOKEN` | unset                     | TURN relay for calls from outside the host's network       |
| `SETI_API_TOKEN`                                      | unset                     | Seti's EA token; the unit loads `local-token-ea`           |
| `SETI_API`                                            | `http://127.0.0.1:3006`   | Where the EA reaches Seti                                  |
| `EA_PORT`                                             | `3007`                    | Port on `127.0.0.1` that answers only `/health`            |
| `EA_MODEL`, `EA_TEXT_MODEL`                           | `gpt-6-sol`, same         | Voice model, and the chat model when different             |
| `EA_REASONING_EFFORT`                                 | `none`                    | `default` for a model without reasoning, such as `gpt-4.1` |
| `EA_THINK_MODEL`, `EA_THINK_EFFORT`                   | `gpt-6-sol`, `medium`     | The reasoning model the think tool hands hard questions to |
| `EA_LLM_API`                                          | `chat`                    | `chat` for Chat Completions, `responses` for Responses     |
| `EA_LLM_BASE_URL`                                     | unset (OpenAI)            | Another OpenAI-compatible endpoint for every model request |
| `EA_LLM_API_KEY`                                      | unset                     | That endpoint's key; credential `ea-llm-api-key`           |
| `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL`             | library voice, flash v2.5 | The voice; another model must speak the EA's language      |
| `EA_HISTORY_MAX_TOKENS`                               | `8000`                    | Conversation kept per call, at least 200                   |
| `EA_INBOX_POLL_SECS`                                  | `5`                       | How often the EA checks its inbox                          |
| `SETI_EA_MODEL_DIR`                                   | `~/.cache/seti-ea/models` | Wake word model; `XDG_CACHE_HOME` moves the default        |
| `SETI_EA_SOCKET`                                      | `SETI_HOME/run/ea.sock`   | The socket Seti reaches the EA on                          |

The default voice comes from the ElevenLabs Voice Library. ElevenLabs serves library voices through
the API on paid plans only, so on a free plan set `ELEVENLABS_VOICE_ID` to a voice in your own My
Voices. Its id is on the voice's page.

### Scripts

| Variable                            | Used by                  | Purpose                                          |
| ----------------------------------- | ------------------------ | ------------------------------------------------ |
| `SETI_DIR`, `SETI_REPO`, `SETI_REF` | `scripts/install.sh`     | Clone path, repository and ref for the curl run  |
| `SETI_URL`, `SETI_TOKEN_FILE`       | `deploy/health-check.sh` | Where Seti answers and the token to call it with |
| `SETI_UNIT`                         | `deploy/health-check.sh` | The service whose repeated crashes end its wait  |

Development and tests also read `SETI_TEST_DATABASE_URL`, `SETI_TEST_REDIS_URL`,
`SETI_POLLER_LOOPBACK`, `SETI_PUSH_LOOPBACK`, `SETI_MOD_TEST_UPSTREAM`, `SETI_PLANNER_MODULE`,
`SETI_SDK_MODULE`, `SETI_TERMINAL_SHELL`, `SETI_CODEX_PIN`, `SETI_GEMINI_PIN`, `SETI_PROBE_DELAY_MS`,
`SETI_PR_POLL_MS`, `SETI_AWAY_MS` and the `SETI_E2E_*` variables; production ignores the loopback,
upstream, module, terminal shell, Codex pin, probe, poll and away ones.

## Optional pieces

### Executive Assistant

The EA is a Python process (pipecat) that Seti reaches on its unix socket, `run/ea.sock` in the
Seti home; its port `127.0.0.1:3007` answers only `/health`. `scripts/install.sh --with-ea` installs
uv, the EA's dependencies and its wake word model (about 9 MB, in `~/.cache/seti-ea/models`), asks
for the keys without echoing them, and starts `seti-ea.service`. The chat needs only the OpenAI
key; calls also need Deepgram and ElevenLabs, and the TURN keys for calls from other networks.
With `--yes` it asks nothing, so the EA starts without keys: it runs, waits for them and says so
once in its log, and the installer's closing lines list each key file still empty in
`~/.seti/credentials`. Fill them and restart `seti-ea.service`, or set the model and key in
Settings, EA, Provider; Settings, EA shows the same steps.
`GET /api/ea/health` lists missing keys, and Settings, EA holds the wake word, audio devices,
models and Address as: the title or name the EA calls you now and then, empty for no title, which
is the default.

Language on the same page sets what the EA listens, speaks and writes in: English, one of the 31
other languages both Deepgram Nova-3 and ElevenLabs Flash v2.5 cover, or Multilingual. The wake
phrase stays in English words, since the wake word model knows only English sounds.

To add a key later, write it to its file and restart both services:

```sh
(umask 077; printf '%s\n' 'sk-...' > ~/.seti/credentials/openai-api-key)
systemctl --user restart seti.service seti-ea.service
```

#### The provider in Settings

Settings, EA, Provider sets the EA's model provider from any device, a phone included: OpenAI or
another OpenAI-compatible endpoint, the API, the model or deployment name, the reasoning effort and
the key. Test asks the model for one short answer with those settings and shows its reply or its
error. Save hands them to the EA, which checks them and restarts, ending a live call; Seti keeps
them only once the EA took them, or when the EA is not running. Host file deletes them and the EA
goes back to its files.

One rule decides the source: while a provider is saved in Settings, it wins over the host file for
every model setting, and the EA's voice, chat and think tool all use its one model at its one
effort. Speech, voice and TURN keys stay in the host files. An install that never saves a provider
keeps working as before. The card's In use line shows which source the running EA has.

The key is write-only. Seti seals it in its secret store, never shows it again and sends it only to
the EA's unix socket, `run/ea.sock` in the Seti home, in a folder only the Seti user may enter.
Seti reaches the EA for everything else on the same socket. Both sides derive the path from
`SETI_HOME`, so give `seti.service` and `seti-ea.service` the same `SETI_HOME`, or the same
`SETI_EA_SOCKET`; `seti doctor` flags an EA on another path. Keep the socket under the Seti home,
never in a folder a sandbox mounts. When the EA cannot set the socket up, it runs without it, Seti
shows the EA as not running and `seti doctor` says why. A saved key belongs to its host: change the
base URL to a different host, or switch to OpenAI from an endpoint elsewhere, and the card asks for
that host's key. The
base URL must be https, or plain http on `localhost` for a model served on the same machine. The
EA, agents and mods can neither see nor change any of it.

When the EA starts it asks Seti for a saved provider before it checks its host file, so a broken
host file does not stop an EA that Settings configures. Until Seti answers, or for two minutes when
Seti does not, the EA's inbox makes no model call; a chat or a call in those first moments uses the
host file.

#### Another model endpoint

The EA sends every model request (calls, the chat, the think tool, translations and summaries) to
OpenAI unless `EA_LLM_BASE_URL` names another OpenAI-compatible endpoint, such as an Azure AI
Foundry resource. That endpoint takes its own key, `EA_LLM_API_KEY`, so the OpenAI key is never
sent anywhere else. `EA_LLM_API=responses` moves calls and the chat from Chat Completions to the
Responses API, which reasoning models need to call tools at a reasoning effort above `none`. The
think tool and translations always use the Responses API.

1. Write the endpoint's key to its file:

   ```sh
   (umask 077; printf '%s\n' '<endpoint-key>' > ~/.seti/credentials/ea-llm-api-key)
   ```

2. Add the settings to `~/.seti/ea.env`. On Azure the model names are your deployment names:

   ```sh
   EA_LLM_API=responses
   EA_LLM_BASE_URL=https://<resource>.cognitiveservices.azure.com/openai/v1/
   EA_MODEL=<deployment>
   EA_THINK_MODEL=<deployment>
   EA_REASONING_EFFORT=low
   ```

3. Restart the EA with `systemctl --user restart seti-ea.service`. A unit installed before this
   setting existed needs `LoadCredential=ea-llm-api-key:%h/.seti/credentials/ea-llm-api-key`
   (see `deploy/seti-ea.service`) and `systemctl --user daemon-reload` first.

On the Responses API the EA asks the endpoint once per model and effort when it starts, and stops
with a message naming the setting to change when one is refused; many reasoning models accept
`low` at the least. Settings, EA shows the API and host on the Voice model line. To go back,
remove or comment out those lines and restart the EA; the key file can stay.

A call keeps going while Seti is in the background, as when you switch apps on a phone, and ends
only once the browser declares the network path failed, after about 30 seconds. Each call end is
audited as `ea.call_ended` with its reason and length, never audio or words. On desktop browsers
the EA keeps hearing you from a hidden tab. Android and iOS silence the microphone of a browser in
the background, so there the call stays connected and the EA's voice keeps playing, but the EA
hears nothing until you return; the call says so, and on return Seti reopens the microphone and
tells you how long the EA could not hear you. Opening the Android app again from its icon or a
widget returns to the running call instead of reloading it, once the app is updated.

The Android app never opens the microphone itself: from the moment you start a call it holds a
microphone foreground service, so the call keeps hearing you in the background, and it asks for
the microphone and notifications at that call if they are missing. The service asks Seti whether
the call is still live and ends with it; it needs neither verified app links nor Chrome's
notification permission, so it works on a Seti reachable only on a VPN. A phone paired before
this needs pairing again (Settings, Sign-in, Phones) to hold calls. After a call, Settings,
EA, Background mic says whether the call still heard you while you were away.

On Android, Chrome sends call audio to a Bluetooth headset only when Chrome may use Nearby devices
(Android settings, Apps, Chrome, Permissions). A headset that connects mid-call takes over once the
device list settles, and the Audio button in the call does the same on demand.

### Separate node

`--split-node` sets `SETI_NODE=split` and installs `seti-node.service` (from
`deploy/seti-node.service`), which runs `scripts/start.sh node`: the agents' sessions run in that
process, and `seti.service` reaches them over `~/.seti/run/node.sock`, a socket in a folder only
your user may enter. A restart of `seti.service` then keeps running turns going.
`scripts/upgrade.sh` restarts the node only when the code the node runs or the package files
changed (`pnpm --dir server run build-id` prints the id it compares), and Seti records the node's
running turns before the node cuts them. `seti doctor`
checks the socket. Logs are in `journalctl --user -u seti-node.service`.

Split mode still has gaps that a single process does not:

- The node still reads some settings from the database itself. It reads no secret value and runs
  without the secret store key.

### Redis

Without Redis every cache read misses and Seti still works; the installer writes
`SETI_REDIS_URL=off` unless you choose Redis. `--with-redis` installs Seti's own Redis instance on a
unix socket only your user can open, with no TCP port and no persistence (`deploy/seti-redis.conf`
and `deploy/seti-redis@.service`). It masks the stock `redis-server` unit so nothing listens on a
port.

### pgvector

pgvector, with an embeddings endpoint, lets search match by meaning as well as by words: the palette's
`?` search and the EA's search then find a conversation about a topic even when it never uses the
query's words. Only a superuser can create the extension, so do it once Seti has created its
database. Settings, EA, Search and `seti doctor` show the exact commands for your database; Seti
picks the extension up within a minute, with no restart. When the server lacks the package they
show both steps, with the package for its major version; when it has the package (as the official
`pgvector/pgvector` images do), only the second:

```sh
sudo apt-get install postgresql-16-pgvector
sudo -u postgres psql -d seti -c 'CREATE EXTENSION IF NOT EXISTS vector'
```

### Embeddings endpoint

Settings, EA, Search takes any OpenAI-compatible embeddings endpoint: a base URL, the model or
deployment name, an optional vector length and a key. Examples are OpenAI's API
(`https://api.openai.com/v1`), an Azure OpenAI resource's v1 API
(`https://<resource>.openai.azure.com/openai/v1`, with the embeddings deployment's name as the model)
and a model server on the same machine (`http://localhost:11434/v1` for Ollama), which needs no key
and keeps every conversation on the machine. Left empty, the key is the EA provider's when the EA
uses the same host. Test embeds one sentence; Save checks the same and moves the index to the new
endpoint, and a new model or length embeds every document again in the background. With no
endpoint saved, Seti embeds with OpenAI when it finds an OpenAI key on the host.

### Credentials and connections for agents

Sandboxed agents hold no keys or tokens; the agent's egress proxy adds them. For Anthropic it uses
the Claude token in Settings, Credentials (from `claude setup-token`), otherwise the host's Claude
Code login, and adds it to model calls, not to the rest of your account
([What an agent can do with your Claude login](security.md#what-an-agent-can-do-with-your-claude-login)).

New connection starts at a list of services to pick by name. Each one asks only for what that
service needs, in the service's own words, and fills in the hosts, header, token URL and scope:

- Microsoft Entra app: the Directory (tenant) ID, the Application (client) ID and a client secret.
  A token is for one API, so each API ticked (Microsoft Graph, Azure Resource Manager, Key Vault,
  Azure Storage) becomes its own connection with the same app.
- Google service account: the JSON key file, the APIs to reach (Admin directory, Gmail, Drive,
  Sheets, Calendar, Cloud Platform) as one connection, and optionally the Workspace user to act as
  under domain-wide delegation. Each API asks for its read-only scope until its Write switch is on.
- Services that take one key, such as OpenAI, ElevenLabs, Stripe, Slack, Cloudflare, Linear, Notion
  and Sentry. Twilio and Jira Cloud take the key as a Basic auth password, which the agent sends
  and the proxy swaps in.

Custom opens the form with every field for a service the list does not have. The list is
`shared/src/connection-key-services.ts` and `shared/src/connection-template-list.ts`.

A connection is one service's access, made in Settings, Connections: its name, the hosts it may
reach (exact or `*.suffix`), how Seti signs in, and the values that takes. Agents see its variable,
such as `STRIPE`, holding a placeholder that the proxy swaps for the value on those hosts only, in
the URL and headers (EGR-5 in [the protocol](protocol.md#73-egress)). With "Seti adds it" on, the
proxy also sets a header from a template (`Bearer {{value}}`) on every request to those hosts
(EGR-7). The value goes into a request body only when Body is on for the connection, which it is
not until you turn it on; without it, the proxy refuses a request that carries a placeholder in
its body and sends nothing (EGR-14, EGR-15). A connection signs in one of four ways:

- A key the user pastes.
- OAuth client credentials, with a client secret, Basic auth or a private key JWT (Entra
  certificates).
- A refresh token, which Seti trades for access tokens and keeps the newest one of.
- A signed JWT (RFC 7523): Seti signs an assertion with the connection's private key and issuer
  and trades it for a token, as Salesforce and Okta take it. With no issuer, a Google service
  account key file supplies both, and Seti checks the file can sign when it is pasted.

For the OAuth kinds Seti mints a short-lived token and mints again after a 401; Test mints one
without showing it. A connection can be added without its values, which you fill in later. Values
are write-only. Pollers send a connection by its name.

### Logging in to a web app

An agent that tests a web app often logs in by posting an email and a password, as JSON or a
form, to the app's login endpoint. The password is a connection like any key, with Body on so the
proxy swaps it into the request body:

1. In Settings, Connections, add a Custom connection and pick the kind Web login, which starts
   with Body on.
2. Name it, such as `staging_login`, and give the app's host, such as `app.staging.example.com`,
   and the API host too if the login posts there.
3. Paste the password as its key and switch the connection on in the agent's credential.

The agent sees `STAGING_LOGIN` and posts `{"email": "qa@example.com", "password":
"$STAGING_LOGIN"}`; the app receives the real password, and nothing else does. Give the agent the
email in its task, since it is not a secret. Body also swaps into form and plain text bodies and
multipart text fields, never into a file. A host that echoes a request body back, as some
validation errors quote the input, can show the value to the agent, so turn Body on only for a
host you trust; [Security](security.md#connection-values-in-request-bodies) has the trade-off.

A credential is the bundle an agent picks, managed in Settings, Credentials. The built-in Default
holds what Seti had before credentials; more of them let different agents use different access. A
credential carries:

- GitHub sign-in: fine-grained tokens, a default one and one per user or organization for repos the
  default cannot reach, and a GitHub App, whose work shows as its bot account. Without either,
  agents reach GitHub anonymously.
- An AWS role that Seti assumes with the host's own AWS credentials, with the trust and
  permission policies to create it with.
- An access set: on or off for SSH hosts, AWS, MCP servers, context packs and plugins, and hosts its
  agents reach beside the shared allowlist. An item the set does not name follows the default for
  every agent.
- Connections: each connection is switched on per credential, from either page, and a new one is in
  none.

To have a credential's agents act as a GitHub App:

1. On GitHub, open Settings, Developer settings, GitHub Apps, New GitHub App. Give it a name, turn
   off Webhook, and grant the repository permissions its agents need, with Contents read at least.
2. Create it, note its Client ID, and under Private keys generate a key; GitHub downloads a `.pem`
   file.
3. Install the App on each user or organization its agents work in, on all or chosen repositories.
4. In Seti, open Settings, Credentials, the credential, and press Set on its GitHub App row. Enter
   the Client ID and paste the `.pem` file or pick it with Key file, then Save.

Seti signs in as the App before it saves, then shows the bot login and the accounts the App is
installed on; Test signs in again. An owner's own token still wins over the App, and the App wins
over the default token ([Security](security.md#github-app-sign-in) has the details).

Each agent picks a credential in the New agent dialog or its details; a change applies from its
next turn. Credentials apply to sandboxed agents (SEC-1 in
[the protocol](protocol.md#8-secrets-and-connections)); an unsandboxed agent uses the host's own
access, unless you turn on Proxy in its access.

Proxy sits beside Docker in an agent's access (Settings, Access, Services, Edit). It is a switch
only while the agent runs outside the sandbox, and off until you turn it on; in the sandbox it
reads "In the sandbox: always on", as Docker reads "Outside the sandbox: as you" for an
unsandboxed agent. On, from the next turn its processes, terminals and `!` commands send their HTTP
through the agent's egress proxy, so its credential's connections and GitHub token, your GitHub
rules and asks, the allowlist and the audit apply as in the sandbox (SBX-21). Nothing holds the
agent to it: it can unset the variables or use your own logins, ssh and Docker. Use it for an agent that must stay
outside the sandbox; for Docker, prefer the sandbox with Docker on, which the proxy then enforces.

An agent follows its credential's set from its next turn, except where it has its own choice. Each
row of the agent's Access says where its state comes from: Custom (its own choice), Credential (its
credential's set) or Inherited (the default for every agent). Reset on a row goes back to the
credential, and Reset all drops every own choice. Save access copies an agent's access into its
credential after a preview that names which items change and which other agents each one turns on
or off; a save after anything in the preview changed is refused, and the dialog shows it again.
Picking a credential with a set says first what the switch turns on and off; Reset own drops the
agent's own choices in the same step. Only you change a set or reset an agent's access: the EA,
agents and mods cannot, and the EA cannot move an agent to a credential that turns on an SSH host,
AWS or a host it lacks (SEC-15 to SEC-18 in [the protocol](protocol.md#8-secrets-and-connections)).

### MCP servers for agents

Settings, MCP servers turns each server off or on by default for every agent without its own
choice, claude.ai connectors and plugin servers included. Each row also says what Seti recognises
the server as: Slack, Slack client, Gmail, WhatsApp, As Slack, As mail or As WhatsApp for a server
you treat as one, or Generic for every other server, with what that brings in its tooltip
(TOOL-17). Treat as on a server of the user scope that Seti does not recognise lets you choose
Slack, Mail or WhatsApp, confirm what each tool does from Seti's suggestion, and name the
arguments of a send; every send and every tool you leave unsorted then waits for you with a send
card (TOOL-18 to TOOL-20). An agent can turn servers on or off for
itself in the Access list of the New agent dialog or the agent's details, and Seti denies the rest
to that agent (EGR-12 in [the protocol](protocol.md#73-egress)).

Add server opens a catalog of common connectors and searches the
[MCP Registry](https://registry.modelcontextprotocol.io) (`SETI_MCP_REGISTRY_URL`); picking one
fills the form, and the values stay yours to enter. Google Workspace servers take your own OAuth
client; Seti passes its secret to `claude mcp add` through `MCP_CLIENT_SECRET`, never on the
command line. Servers that sign in with OAuth show Sign in once added.

Sign in sends you to the provider and the provider sends you straight back to the address you
have Seti open on, on the phone app too, with nothing to paste. A server that offers client
registration needs nothing more. A server with your own OAuth client, such as Google's, shows
Redirect URI on its card: the exact address its sign-in sends, the callback on the address you
are using, such as `https://seti.example.com/api/mcp/auth/callback`. Add it to the authorized
redirect URIs of the client whose ID the server was added with. For Google that client must be of
type Web application; a Desktop app client has no redirect URIs to add, so a server added with one
needs a new Web application client: remove the server and add it again with the new client's ID
and secret. Google accepts `https` on a public domain, and plain `http` only on `localhost` and
`127.0.0.1`. On `http://seti.localhost` the card says to open Seti on `http://localhost` with the
same port instead, and Sign in stops before sending you to the provider. A VPN-only address works,
since only your own browser follows the redirect; the public addresses for share links and
webhooks never serve it. A server that accepts only `localhost` addresses keeps the paste box, and Paste
instead in the sign-in dialog does the same on demand.

### An MCP server that needs your machine

A stdio server runs inside each agent's sandbox, so it cannot reach a service on the host's
`localhost` or files outside the agent's folders. For a server that needs them, such as one that
talks to a local bridge, add it to the user scope of your Claude Code config (`claude mcp add
--scope user`). Then turn on Host beside it under Settings, MCP servers, and confirm. From each
agent's next session, Seti runs the server on this machine and relays its tools into the
sandbox under the same names, so your rules for `mcp__<server>__*` keep working. Every call
still waits for your rules or your answer. A change to the server's command, arguments, variable
names or folder turns Host off in effect until you turn it on again. See
[security](security.md#mcp-servers-that-run-on-the-host) for what that trusts, and TOOL-13 to
TOOL-15 in [the protocol](protocol.md#9-shared-tools).

### Plugins for agents

Settings, Plugins lists two kinds of plugin. Seti defaults are local plugin folders (Local) that
Seti loads into its agents without changing Claude Code. Claude Code plugins live in
Claude Code's user settings, so the terminal and every Claude Code agent load the ones turned on
there, read-only; Codex and Gemini agents load neither kind. A plugin from a local marketplace
(`claude plugin marketplace add <folder>`) loads from that folder, which a sandboxed agent sees
read-only at the same path. A plugin's hooks and MCP servers run inside every Claude Code agent
that loads it, with that agent's access, so Seti never shows agents a marketplace folder that any
agent can write: one in or above an agent's working or added folders, Seti's agent and worktree
folders, or a top-level home folder while any agent has home access. It also refuses the folders
the terminal Setup refuses: your home or a folder above it, system folders, hidden paths, runtime
logins, browser profiles, key stores, and Seti's or Claude Code's own data. Plugins from such a
folder load in your terminal but not in agents, and their row in Settings, Plugins says why; move
the marketplace somewhere no agent works and add it again.

Add lists the plugins the configured marketplaces offer, and Install runs
`claude plugin install <name>@<marketplace>` at user scope. Plugins run third-party code on the host
as the Seti user, so install only ones you trust. Marketplaces takes a GitHub `owner/repo`, a git
URL or a local path. Running agents pick up a change in their next session.

### Shared tools

A script an agent wrote that proved useful can become a shared tool every agent can call
([section 9 of the protocol](protocol.md#9-shared-tools)). The agent proposes it, the request card
shows the whole script, and Allow publishes it. Settings, Plugins lists the shared tools with who
proposed each one and when; Code shows the arguments and the script, the switch turns a tool off
for every agent, and Remove deletes it. A script reads its arguments as one JSON object on stdin,
prints its result to stdout, and is stopped after 120 seconds unless the proposal sets up to 600.

### Codex agents

Claude Code is the default runtime. An agent can run on OpenAI's Codex instead; Codex is off by
default, and only you change that.

1. In Settings, Runtimes, turn Codex on. Seti installs the version it is built for into
   `~/.seti/codex/<version>/` and checks it first (RT-11 in [the protocol](protocol.md#35-runtime));
   the status reads Installing, then No key.
2. Under ChatGPT accounts, choose Log in, name the account and choose Sign in with ChatGPT.
   Approve the device code on OpenAI's site. Each login shows the plan windows Codex reports.
   Hover over a meter for its reset time or choose Refresh to check usage again. Choose the active account for new sessions using the default credential.
   Switching accounts leaves existing sessions on their original account. Removing a login stops
   further requests through it. See [account security](security.md#codex-on-your-chatgpt-plan).
   Alternatively, in Settings, Connections, add a connection with your OpenAI key for `api.openai.com`, with the
   header `Authorization: Bearer {{value}}`, in the default credential. The status reads Ready.
   The agent holds a placeholder; the egress proxy puts the key on requests to OpenAI's API only.
3. On the start page, pick a Codex model in the Model selector beside the message box, and an
   effort if you want one, then start the agent. The selector lists Codex models only while the
   status reads Ready, and only the models that passed Seti's checks against OpenAI's own API.
   Until one has, Codex starts no agent: the Codex card and the start page say so, and the
   card names any model that failed a check, with the checks under Details
   ([model proof](model-proof.md)).

When an upgrade moves the pinned version, Seti installs the new one at its start and removes the
old one once no agent runs it. The release's upgrade notes say when a release moves it. With a separate node (`SETI_NODE=split`), `seti.service` installs
it; the node starts the program at the path the server hands it with each agent's spec, from the
same `~/.seti`, and mounts its folder read-only into the sandbox as a single process does.

On a machine without network access, put a `codex` program of the pinned version somewhere, with
the `codex-code-mode-host` program from the same package beside it, and name `codex` under
Advanced, Own program, in the Codex card. Without the host, models newer than gpt-5.5 get no
working tools and run nothing. A program you name must report the pinned version, so an upgrade
that moves the pin stops Codex until you act: Seti tells you once, on every device with push and
as a notice in the page, and the model lists show Codex as "Cannot start" instead of dropping
it. The Codex card then offers two fixes beside the reason: Seti's Codex clears your program and
installs the pinned version itself, and Change path opens the field to name a program of that
version. Only you can press them (RT-22 in [the protocol](protocol.md#35-runtime)).
`seti doctor` shows a Codex line while Codex is on.

A Codex agent runs only in the sandbox. Seti's rules answer its calls: a guard or deny rule
refuses at once, an allow rule or Seti's read-only list runs the call, and every other command,
edit and tool call asks you. A call to one of your tool servers runs without asking only when an
allow rule of yours names that server or tool. Turn Rules decide off in the Codex card under
Settings, Runtimes to answer every call yourself; an upgrade keeps the choice you made. A Codex
agent shows a summary of its reasoning where a Claude agent shows its thinking, which costs a few
output tokens per model call. A Codex agent reads your `~/.claude/CLAUDE.md` as its global
instructions, read-only, and a folder's `CLAUDE.md` when the folder has no `AGENTS.md`, as a
Claude Code agent does. It also gets your skills from `~/.claude/skills`, read-only, listed in its
instructions; skills in its own folders are never offered. A Codex agent gets the MCP servers a
sandboxed Claude Code agent gets from your Claude Code config: local servers without keys run in
its sandbox, and remote ones over streamable HTTP reach it when they need no key or the proxy signs
them. Every call to them asks you, unless an allow rule of yours names the server or tool and Rules
decide is on. SSE servers and claude.ai connectors are Claude only; the agent's access marks each
server it cannot use and says why. A Codex agent takes the compaction rule's instructions, and
its Compact at with a Context window as a token limit; it always compacts near its own limit, so
Auto compact off and a Context window alone do not apply, and its settings say so. Codex agents
have no side chat, rewind, Bypass or plugins.
Their cost is an estimate from OpenAI's price table in `shared/src/providers.ts`, which names the
day it was read; to update it, copy the standard rates from OpenAI's pricing page into that table,
set `asOf` to the day, and run `pnpm check`. A change the provider announces for a later day goes
in as a new row with that day as its `from`, so calls are priced at the rates of their own day.

With both runtimes set up, any agent with Seti control can ask the other one for a second
opinion with its `second_opinion` tool: a Claude agent asks Codex, a Codex agent asks Claude.
The other model answers once, with no tools and none of the agent's folders, in a sandbox that
reaches only its provider with the agent's credential, so the credential needs that runtime's
key. The transcript shows one row, "Asked gpt-5.5: ...", that opens to the question and answer;
its cost counts toward the agent's and shows under Cost in its settings. An agent may ask 20
times an hour and 60 a day. Given one of its linked pull requests instead, the other model
reviews the PR's diff, which Seti reads with your `gh` login; the review goes back to the agent
and folds under that PR in the agent's PR list, and nothing is posted to GitHub.

An agent at Seti control Self or Full with its Workers switch on can start a helper on either
runtime with `start_task`, which runs sandboxed with at most the caller's access and approvals. The helper sits right under its
caller in the agent list, and the Home graph links the two. With `include_brief`, Seti adds a
brief of the caller's work after the prompt: what it was asked, its plan, steps, files and PRs,
redacted and without direct messages. The EA's `start_task` takes `brief_of` to brief a new
agent on any agent's work.
With `wait_minutes`, the caller waits in its call for the helper's first turn and gets its final
message back, while its row reads "Waiting on" and the helper's title; past the time, or when it
is interrupted, the helper's end arrives as an update instead. A helper cannot start agents, and
an agent may have 4 helpers running and spend $10 on helpers a day.

Seti ships no roles; you write your own on the Context page under Roles, or start from one of
two examples there: PR reviewer, which reads a pull request and comments on it, and Researcher,
which investigates a question and writes a report to its Seti workspace. Seti adds an example only
when you pick it, never over a pack of the same name, and it is then your own role to change or
delete (ENT-27 in [the protocol](protocol.md#32-turn-session-workspace)). A role can name the
model its agents run on: open the role and pick one under Runs on. A start that names the role,
such as `start_task` with `role: "Release lead"`, then runs on that model unless it names its own;
while that runtime is off the agent runs on your default and its setup says why. Interactive Codex
agents can delegate to native subagents. Each child turn has its own progress, approvals and stop
control. Use a Seti helper agent for work that needs its own workspace or a separate task.

An agent can move to the other runtime and keep its work: open the model in its message box and
pick a model under Move to another runtime. It keeps its title, folders, PR links,
transcript and cost; it starts a new session on that runtime, or resumes the one it had there
before, and its next message brings a brief of its work. Background work and Bypass end. A move
to Codex needs the agent sandboxed and an OpenAI key in its credential. The EA does the same with
`restart_agent_session` and a `runtime` after your yes, and a moved agent's approvals are never
looser than before when the EA or another agent moved it.

### Gemini agents

An agent can also run on Google's Gemini models through Gemini CLI. Gemini is off by default, and
only you change that.

1. In Google AI Studio, create an API key in a Google Cloud project with billing on. Keys on the
   free tier let Google use your prompts to improve its products.
2. In Settings, Connections, tap `+ Connection`, search "Gemini" and pick Gemini API (host
   `generativelanguage.googleapis.com`, header `x-goog-api-key`). Paste the key into its field,
   keep it in the default credential, and tap Add. Type the key into Seti only, never into a chat
   with an agent or the EA.
3. In Settings, Runtimes, turn Gemini on. Seti downloads the Gemini CLI version it is built for
   into `~/.seti/gemini/<version>/`, checks the package's sha512 and the bundle's sha256 first
   (RT-11), and the status reads Ready once the key is there. Turning Gemini off removes the copy.
4. On the start page, pick a Gemini model in the Model selector. It lists only the models that
   passed Seti's checks against Google's own API; until one has, Gemini starts no agent, and the
   Gemini card names any model that failed a check, with the checks under Details
   ([model proof](model-proof.md)). The Gemini card sets the model new Gemini agents start with.

A Gemini agent runs only in the sandbox, and Seti's rules answer its calls as they answer a Codex
agent's, with Rules decide in the Gemini card. Gemini CLI itself runs a few read-only commands,
such as `cat`, `ls` and `grep` in the agent's folder, without asking; the card and the start page
say so, and the sandbox is what limits them. The agent's cost is an estimate from Google's prices
as of the date the card shows. Gemini agents have no Auto mode, Bypass, dreams, side chat, rewind,
plugins, claude.ai connectors, slash commands of Claude Code or model fallback, and a held call
cannot be edited before you allow it; each such control reads "Not on Gemini". A message sent
during a turn waits for the turn's end, and subagents run but do not show as threads.

### Access: defaults and per-agent choices

Everything an agent may reach follows one model: each SSH host, AWS, MCP server, context
pack and Seti plugin has a Default switch in its settings page, and an agent's Access list, in the
New agent dialog or its details, turns any of them on or off for that agent alone, with a reset back
to the default. A choice equal to the default is not stored, so the agent follows later changes of
the default.

Settings, SSH holds keys and hosts. Seti generates a key, seals a pasted private key, or reads a
key file on this machine (such as `~/.ssh/id_ed25519`) when an agent needs it, and never shows a
private half again. A host has an alias, address, port, login user, a login, an optional jump
host and a few safe ssh options. The login is Key or Password: a server that accepts only a
password, such as many SFTP servers, gets Password, which Seti seals and never shows again; leave
the field empty when you save other changes to keep it. Check host fetches its host keys to pin
and logs in once, and nothing contacts a host before that; a password host gets its password only
on the check after you trust its keys. An agent reaches a host when its Access or the host's
Default turns it on, or when its credential bundles the host, and every jump host needs a login
too (EGR-10 in [the protocol](protocol.md#73-egress)). The agent uses `ssh`, `sftp`, `scp` and
`rsync -e ssh` with the host's alias either way; for a password host Seti logs in outside the
agent's sandbox and the agent shares that connection, so it never holds the password (EGR-23).
When the server refuses the password, or its host key no longer matches, Seti stops logging in
to it for every agent, so the account is not locked out, and the host shows why; type the
password again and save, or run Check host, to let it try again (EGR-25). Seti logs in to a
password host when an agent first uses it and again after the server ends the connection, as
managed SFTP gateways do after a few transfers or when idle, so each use takes a second or two
longer then. A gateway that takes only a few sessions on one connection makes one use fail once;
Seti then knows the number and logs in again before the connection runs out. Seti logs in to one
host for one agent at most 6 times in 10 minutes, and for all agents at most 20 times; an agent
that uses such a host more often waits, and its ssh says until when. When a master ends, the
service log shows its last few ssh lines, so `journalctl --user -u seti.service` tells whether
the server ended the connection or refused a session (EGR-26). New hosts and AWS start off. AWS
uses the role of the agent's credential. An install upgraded from free-text ssh config had its hosts made from that config;
the audit log's `system.ssh_migrated` event lists every guess and every dropped line.

If a managed SFTP server accepts SSH but stalls on a second session, open **Settings, SSH**,
select the password host and turn on **Fresh connection for each session**. Seti waits for
an active transfer to finish before replacing the connection. Each new SSH, SFTP or SCP
session uses a login. Batch several transfers in a single SFTP session to stay within the
limits above. Other hosts continue to reuse connections.

### Compaction

Settings, Lifecycle, Compaction sets when agents summarise their conversation as the context
fills and what each summary keeps; an agent's settings can give it a rule of its own. By default a
Claude Code agent compacts against a 400k-token context window, starting about 33k short of it,
and each summary keeps the sections Seti lists. Claude Code never compacts against more than the
model holds, so a model with a 200k window compacts against its own window as before. Clear
Context window to leave the point to Claude Code, which compacts near the model's full window. An
install that never saved a rule follows the default, and agents take a change at their next turn;
a rule you saved, and an agent's own rule, stay as they are. Codex agents take no window without
Compact at, as [Codex agents](#codex-agents) says.

### Your tools in an agent's terminal

A terminal you open in a sandboxed agent (This agent) runs inside the agent's sandbox, whose home
is the agent's own, so out of the box it has none of your aliases, configs or plugins. Setup in a
terminal's menu brings them in, and it changes nothing until you save something there:

- Aliases holds one file of aliases, functions, prompt settings and `source` lines, at most 16 KB,
  in the syntax of your shell. The terminal runs your login shell when that is zsh, else bash, and
  reads the file after the system's login profile.
- Folders lists up to 12 folders or files of yours that the terminal shows read-only: one under
  your home at the same place under the terminal's home, another at its own path.

Put a tool's files in Folders and the lines that load it in Aliases. For Neovim, list
`~/.config/nvim` and `~/.local/share/nvim`, and its program folder when it is not under `/usr`,
such as `~/.local/nvim`, with `export PATH="$HOME/.local/nvim/bin:$PATH"` in Aliases. For zsh with
a plugin manager, list its folder, such as `~/.oh-my-zsh`, and in Aliases set
`export ZSH="$HOME/.oh-my-zsh"` and `source "$ZSH/oh-my-zsh.sh"`. For a prompt theme, list its
config file, such as `~/.config/starship.toml`, and add `eval "$(starship init zsh)"`. Programs
under `/usr` are there already.

Everything listed is read-only, so install and update plugins in the home terminal; a plugin
manager that tries to install inside an agent's terminal reports that it cannot write. Once set
up, the terminal's home is at your own home path and holds only what you list, the agent's ssh
files, the toolchains Seti shows every sandbox and the runtime's files, with the agent's work
folders at their own paths. The agent's private home is not shown, so tools the agent installed
there, such as programs in its `~/.local/bin`, are gone from the terminal; list your own instead.
The work folders, the runtime's files (such as `~/.claude`) and `~/.pki/nssdb` are the agent's
writing, so a tool that reads them, such as `claude`, reads the agent's files. Its history, tool state, caches,
`/tmp` and sockets (`HISTFILE`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`, `ZSH_COMPDUMP`, `TMPDIR`,
`XDG_RUNTIME_DIR`) go to a folder of the agent's that the agent cannot see, removed with the
agent's sandbox state. A terminal you open after saving loads the new setup; one already open
reloads the file with `. /run/seti-terminal/aliases.sh`. A line the shell cannot run shows its
error and the shell still opens. A folder that stops passing Seti's checks, for example because an
agent was given it since, is left out and Setup says why.

The terminal still opens in the agent's folders, so a git-aware prompt, a script or an editor's
project settings there may run the agent's code, which can read your aliases file and every file
you list. List only what you would show the agent, and leave out tokens, keys, `.env` files and
your whole home: Seti refuses those it knows and warns about names that look like credentials, and
[Security](security.md) says more. Seti keeps the file and the list under `~/.seti/terminal`
(`SETI_HOME`), outside its database, so backups do not carry them. The agent's own shells never
load any of it, and the home terminal and an unsandboxed agent's terminal keep your own startup
files.

### Docker for an agent

An agent that runs a repository's containers, such as an end-to-end suite started with
`docker compose`, needs Docker on in its access. Each such agent gets a rootless Docker engine of
its own, so this machine needs:

- the `uidmap` package (`newuidmap` and `newgidmap`): `sudo apt-get install uidmap`;
- a subordinate id range of 65536 for the user that runs Seti in `/etc/subuid` and
  `/etc/subgid`, which Ubuntu's `adduser` creates (`sudo usermod --add-subuids 100000-165535
--add-subgids 100000-165535 "$USER"` adds one);
- Docker Engine's programs on `PATH` (`dockerd`, `containerd`, `containerd-shim-runc-v2`, `runc`,
  `docker-proxy` and the `docker` CLI), with `ip`, `iptables` and `nsenter`, and the compose and
  buildx plugins in a system `cli-plugins` folder. A host with Docker Engine installed has them
  all; each agent's engine reuses those binaries, while the host's own daemon, socket and images
  stay unused, and its service may stay stopped;
- systemd user scopes, as for memory caps.

`scripts/install.sh` offers `uidmap`. `seti doctor` reports each part under Containers: the id
mappers, how many Docker agents your subordinate ids allow at once and the grant that adds one,
where each engine program was found and whether it comes from the host's Docker install, the
compose and buildx plugins, and the free space of the disk that holds the engines' storage beside
the floor under which they stop. Without them the switch is disabled and its tooltip names what is
missing.

Open the agent's Access, turn on Docker and read the confirmation; it applies from the next
turn. Inside its sandbox, `docker`, `docker compose` and BuildKit work as on a workstation:
published ports and `network_mode: host` services answer on the agent's `127.0.0.1`, folders it
binds are writable, and image pulls go through its allowlist, so add the registries it needs
(`registry-1.docker.io`, `auth.docker.io` and `production.cloudfront.docker.com` for Docker Hub;
`ghcr.io` with `pkg-containers.githubusercontent.com`). Containers and build steps get the proxy at
`http://10.0.2.2:3128` in their environment, so `apt`, `pip` and `npm` inside reach the allowlist
too; `docker build` passes it as build arguments. Each Docker agent's engine maps its own slice of 65536 subordinate ids, so the user's grant
sets how many agents can run Docker at once: 65536 ids give one; add more with
`usermod --add-subuids` and `--add-subgids` for more. While other agents hold every slice, the
switch says which. An engine does not start, and refuses pulls, on a disk with less free space
than 5 percent of the disk or 30 GB, whichever is larger (50 GB on a 1 TB disk), and keeps at most 20 GB of images, containers and volumes; the switch says
when Seti stopped it and what starts it again. A change to the agent's folders, home access, SSH
or hidden paths restarts its engine at its next turn, which stops running containers.
Turning Docker off, or archiving the agent, stops its engine, gives the user back anything its
containers handed to other ids in its folders, and removes its containers, images and volumes;
Clean gives ownership back first too.
[Security](security.md#docker-for-one-agent) describes the boundary.

### Allowed hosts and host patterns

Settings, Sandbox lists the hosts every sandboxed agent reaches, one per line with an optional
port: `github.com`, `*.example.com` for every subdomain, or a pattern for names that vary in their
first part. In a pattern `*` stands for any letters, digits or hyphens and `{n}` for digits, both
before the first dot only, so `productionresultssa{n}.blob.core.windows.net:443` covers every
GitHub Actions log host and nothing under another name. The page says what each pattern covers,
and when several listed hosts fit one pattern it offers to replace them with it, with Undo. A host
request's card has Edit host, where you can turn the asked host into a pattern before you allow
it; the preview under the box says whether it still matches what the agent asked for (EGR-20,
EGR-21 and CHG-18 in [the protocol](protocol.md#73-egress)).

Seti refuses a pattern anyone could register a domain for (`foo*.com`) and one that varies the
whole name under a shared service where anyone can create an account or a site
(`*.blob.core.windows.net`, `*.github.io`). A pattern that keeps part of such a name fixed, like
the one above, is taken with a caution: someone else could create a storage account whose name
fits it. Patterns open hosts only; a connection's key still goes to its own hosts alone.

### Permission requests

Settings, Permissions holds the permission rules and the Request timeout, 1 h by default; a request
nobody answers in that time is denied as timed out (PERM-7 and PERM-8 in
[the protocol](protocol.md#74-permission-rules-and-requests)). Off keeps a request waiting until
you answer it.

A fresh install has no rules of yours, so every call outside an agent's own folders asks. When a
probe lists an MCP server with a tool that sends, such as a chat or mail server, the same page
offers a starter set for it, read from the server's own tools: Allow for its reads, Review for its
sends and Ask for its deletes, each part shown in words with the tools it names. Apply adds the set
as global rules in one step, with Undo in its notice; Decline stops the offer for that server. A
server that any rule names already gets no offer, and nothing applies without your Apply (PERM-33).
Pushes and GitHub writes outside your organisations already ask on their own, so no set covers
them. A chat or mail command-line tool becomes a sender once an Ask rule names it, such as
`Bash(chat-cli send:*)` (see [Command-line senders](providers.md#command-line-senders)).

Each of your rules shows how often it matched and when it last did. A rule that matched nothing for
30 days is marked Stale, and the Stale toggle lists only those, so you can remove what no agent
uses (PERM-34). Once you allow the same exact call of an agent three times, its next request offers
Just this, which adds only that call's rule (PERM-35).

### Backups

Seti streams `pg_dump` into encryption to a public key, so the host cannot read its own backups.
Create the key pair once, keep the private key off the host, and add the printed line to
`~/.seti/seti.env`:

```sh
pnpm --filter @seti/server backup keygen /absolute/path/seti-backup.key
```

After a restart Seti writes `seti-<time>.pgdump.enc` into its backup folder every
`SETI_BACKUP_INTERVAL_HOURS` and keeps the newest `SETI_BACKUP_KEEP`. `backup now --env-file
~/.seti/seti.env` takes one on demand.

The backup folder is `~/.seti/backups` until you pick another in Settings, Storage, Backups. Pick
a folder on a second disk or a mounted remote target, such as `/mnt/backup/seti`, so the disk that
holds PostgreSQL's data cannot take its backups with it. Seti makes the folder when it is missing,
refuses one it cannot write to or one inside its own work folders, and leaves backups in the old
folder where they are. The status bar's health carries a Backup item with the last good backup's
age; it turns amber when the last run failed, when the last good backup is older than two
intervals, or when the folder is on the same disk as the data, and the Backups card says which.

A restore goes into a new database in one transaction, so a
failed one leaves that database empty, then verifies its audit chain; point `SETI_DATABASE_URL` at
it, or rename it over `seti` while Seti is stopped:

```sh
pnpm --filter @seti/server backup restore /abs/backup.pgdump.enc seti_restored --key /abs/seti-backup.key
```

A restored database also needs the secret store key; see [Security](security.md).

### Move an agent to another Seti

A Claude agent moves to another Seti install as one file. On the first install, open the agent's
More menu (the actions sheet on a phone) and choose Export: the browser saves
`<title>.seti-agent.gz`, which holds the conversation and the GitHub repositories and branches
of the agent's folder. On the second install, open Import from the agent list's menu, choose From
file and pick that file. The new agent shows the chat that came along and carries on from it
when you send the next message.

A long-running agent's transcript only grows, because compacting adds a summary without removing
what came before. When the whole conversation is too long for one file, the file holds the
conversation since the agent's last compaction: its summary and everything after it, which is
all the agent remembers on the first install too. The moved chat's first line says which you
got. When even that part is too long, Export says so; compact the agent and export again, and
the file starts at that newer compaction. Export runs while the agent is idle and ends at its
last finished reply, and one export runs at a time; Export shows Preparing until the file is
ready.

The file carries the conversation only. The agent's folder, its settings, access, credentials
and connections stay behind, so the moved agent starts with the second install's defaults and a
fresh folder, and its first context line tells it which repositories to clone there. Commit and
push work before you export it. The file holds the conversation in plain text, with credentials
in it redacted, so keep it as you would the chat itself. [ENT-33 and ENT-34](protocol.md) state
the rules, including the size caps a file must keep.

### Storage

Settings, Storage shows what each agent's folders take on disk, largest first, with the total
and the disk's free space at the top. A new agent's folders are its root
(`~/.seti/agents/<task>`); an older agent's are its folder in `~/work`, its worktrees, its
workspace and its sandbox (`~/.seti/sandbox/<task>`), plus any checkout it was given. Sizes come from a walk in the background that stops after 400,000 entries or 20 seconds
per folder; a size it cut short reads "about". An agent's name opens its Files view as a tree,
one level at a time, with each folder's size, a git badge on repositories and a "rebuildable"
mark.

Rebuildable folders are what a reinstall, a build or the tool that made them makes again:
`node_modules`, virtualenvs (`.venv` or `venv` with a `pyvenv.cfg`), `__pycache__`, tool caches
such as `.pytest_cache`, `.next`, `.turbo`, `.gradle`, `.cache` and `.npm`, and a sandbox's
`/tmp`. Build output (`dist`, `build`, `target`, `coverage`) counts only inside a git repository
that ignores it.

- Clean, on each agent's row, lists the rebuildable folders it would remove with their sizes and
  removes them once you confirm. It works only in folders Seti made for the agent, never in a
  checkout you gave it, never on a folder git tracks files in, and never while the agent runs.
- Orphans lists folders in Seti's folders that no agent owns, such as those of deleted agents
  and failed starts, and worktree records whose folder is gone. A folder that changed in the last
  hour, or holds a repository with uncommitted changes or unpushed commits, stays; copy its path
  to look at it in a terminal.
- Automatic clean is off until you turn it on. Then an hourly sweep cleans the agents idle longer
  than 7, 14 or 30 days, archived agents included, and records what it freed.
- Nightly clean is off until you turn it on, and on already if you had Dreaming's Tidy step on
  before. It runs once a night between 01:00 and 05:00 in Seti's zone, for every agent, sandboxed
  or not: it removes finished clones (rebuildable folders first, the whole clone a few nights
  later), `/tmp` entries nobody touched for two days, caches of agents idle a week and rebuildable
  folders unused a week. It never touches a main checkout, a folder in use or unsaved work.
  Dreaming has no say over it. Each agent's row has a Nightly clean switch that leaves the agent,
  or its whole workspace, out. Storage shows what it freed this week, in all and on each agent's
  row, and the finished clones last night kept with why.

Every removal is in the audit log with the folder, its path there and the bytes freed. The EA
can read this page and an agent's tree, and clean one agent once you say yes; only you remove
orphans or change the automatic clean (RES-16 to RES-19 and RES-47 to RES-50 in
[the protocol](protocol.md#15-resilience)).

When a Docker daemon answers the Seti user, the disk row that holds Docker's data root also shows
Docker: its total, what is unused, images, build cache, containers and volumes as
`docker system df` counts them, and when that was read. Seti reads the daemon's socket
(`SETI_DOCKER_SOCKET`, else `DOCKER_HOST` when it names a unix socket, else
`/var/run/docker.sock`) at most every 10 minutes, in its storage worker, and only reads. Prune
unused removes the images no container uses and the build cache no build uses, once you confirm
the amount; it never touches volumes, containers or an image a container uses, and Seti never
prunes on its own. When Docker takes a large share of a disk, the disk warning names it. Only you
prune; the EA reads the numbers (RES-28).

## Channels: webhooks, pollers and reminders

Settings, Channels holds the sources of events: webhooks that apps send, pollers for services that
send none, and reminders. All three feed one event path with the same subscribers, filters,
delivery log and agent updates ([section 10 of the protocol](protocol.md#10-inbound-events)). No
model runs for a channel; only an event wakes the EA or a subscribed agent.

Each agent's subscription says when it gets an update: Agent default (the agent's Updates
setting), Now, After turn or With message, which are the timings of UPD-2 in
[the protocol](protocol.md#5-updates-and-delivery). The channel's subscriber list and the
Channels row of the agent's settings both set it, and the EA and agents set it with the `delivery`
argument of `subscribe_channel`. Only you give a poller extra hosts or secrets,
describe a custom sender, paste a webhook secret or check a sample (CHN-19); the EA and agents at
Seti control Full create and change the rest, the EA after your yes.

### Webhook senders

New, Webhook starts with a picker of the apps that can send. Each app is a sender: a description,
as data, of how it signs a delivery and where its event name, title and link are. The picker lists:

- The catalog in `shared/src/webhook-sender-catalog.ts`: Linear, Bitbucket, Cloudflare, GitLab,
  Grafana, Jira, Make, PagerDuty, Shopify, Slack, Standard Webhooks, Stripe, Svix, Vercel and
  Zapier.
- Senders a mod adds with its own code, such as GitHub and Sentry, which also track states.
- Seti signature, for a sender that can sign with `X-Seti-Signature` or send a bearer secret.
- Custom, at the foot of the picker, for an app the catalog does not list, with the fields below.

After Create, Seti shows the URL to paste into the app with the app's own setup steps. An app that
issues the secret, as Linear does once it has the URL, gets a field for it in the same dialog, and
the webhook refuses deliveries until the secret is saved. Where the app lets you set the secret,
Seti makes one and shows it once. Behind Cloudflare Access, `/hooks/` needs a Bypass application
([Cloudflare Tunnel and Access](#cloudflare-tunnel-and-access)).

| Field                     | What it says                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `signature.scheme`        | `hmac` for a signature, or `token` for an app that sends the secret itself in a header           |
| `signature.header`        | The header with the signature or the token                                                       |
| `signature.algorithm`     | `sha256`, `sha1` or `sha512`                                                                     |
| `signature.encoding`      | `hex` or `base64`                                                                                |
| `signature.prefix`        | What a signature starts with, such as `sha256=`, `v1=` or `v1,`; other entries are skipped       |
| `signature.separator`     | `none`, or `comma` or `space` for a header with several signatures; one match is enough          |
| `signature.signed`        | `{body}`, `{timestamp}.{body}`, `v0:{timestamp}:{body}` or `{id}.{timestamp}.{body}`             |
| `signature.key`           | `text` uses the secret's characters; `base64` its decoded bytes, after any `whsec_`              |
| `timestamp`               | Where the sending time is: a header, a body field, or a part of the signature header such as `t` |
| `max_age_s`               | How old the timestamp may be, 300 seconds unless set                                             |
| `id`                      | Where the delivery id is: a header or a body field                                               |
| `secret`                  | `sender` when the app issues the secret, `generated` when Seti makes it                          |
| `event`, `action`         | Where the event name is, and a body field appended after a dot, as in `issue.create`             |
| `title`, `link`, `detail` | Body fields tried in order for the update's title, link and text                                 |
| `detail_max`              | How many characters of the text, or of the payload when no field holds text, are passed on       |
| `handshake`               | A signed URL check to answer: the field and value that mark it and the field to send back        |

A body field is a dot path such as `data.title` or `alerts.0.labels.alertname`. A timestamp is
read as epoch seconds, epoch milliseconds or an ISO time. An update's title falls back to the
sender and the event name, and its link is kept only when it is an http or https URL.

Linear, for example, signs the raw body with HMAC-SHA256 in `Linear-Signature`, carries
`webhookTimestamp` in milliseconds and sends a `Linear-Delivery` id; its entry in the catalog file
sets those three, `max_age_s: 60`, the event from `type` and `action`, and title, link and detail
paths. In Linear, Settings, API, New webhook takes the URL, and the webhook's page then shows the
signing secret to paste into Seti. A new issue arrives as `issue.create`, so a subscription
filtered to `issue` takes every issue event and one filtered to `issue.create` only new issues.

Sample, on the card of a webhook with a catalog or custom sender, takes the headers and body of a
request copied from the app's delivery log and says whether the signature verifies and what event,
title and link it would produce; it stores nothing and reaches no subscriber. A captured request
is usually older than `max_age_s`, so the answer says a live delivery that old would be refused.
The card's Activity lists every request with why it was refused: `missing signature`,
`signature mismatch`, `token mismatch`, `too old`, a duplicate delivery id, or a secret that is not
pasted yet.

A sender is data only while a shared secret and one of the four signed templates verify it. These
need a mod instead: Twilio (signs the URL and form fields), Discord (Ed25519 and a typed reply),
Zoom (a computed reply to its URL check), Notion (an unsigned token request), Intercom (a HEAD URL
check), Twitch EventSub (no separators in the signed text) and Supabase Auth hooks (a reply body).
[Mods](mods.md#channel-sources) shows how to write one.

### Slack thread replies

A Slack webhook can hand replies to the agents that wrote in a thread (THR-1 to THR-8). Seti
records each Slack message an agent sends with the Slack MCP server's `slack_send_message` or with
`chat.postMessage`, and a later message in that thread reaches the agent as a `thread` update,
framed as words from the named Slack person, not from you. A bot's reply waits for your next
message, a thread sends at most 10 replies an hour, and following stops after 7 quiet days or 30
days. Two switches, both off until you turn them on, decide what reaches agents: Thread replies,
and DM replies, which hands the next messages in a direct message to the agent that wrote there in
the last 24 hours even when they are not threaded. Turning Thread replies on turns DM replies on
with it; you can turn DM replies off on its own. Only you change them, on the Replies row of the
Slack webhook's card in Settings, Channels. While a switch is on and no message event has
arrived, the row says "No message events yet" and names the four events to subscribe to. An
agent's settings list the threads it follows on the Team tab, each with Stop; the EA and the agent
can stop one with `unlink_pr` and `thread`.

Seti never calls Slack for this: replies come only through a Slack webhook, which Slack must be
able to reach at its public URL (behind Cloudflare Access, `/hooks/` needs the Bypass application in
[Cloudflare Tunnel and Access](#cloudflare-tunnel-and-access)).
A poller does not read replies, even one that already reads your Slack mentions; while agents
follow threads and no webhook has Thread replies on, the poller's card and the agent's Team tab say
"Replies need a Slack webhook". To set it up:

1. At api.slack.com/apps, choose Create New App, From scratch, and pick your workspace. A separate
   app keeps the history scopes away from any token you gave a poller.
2. Under OAuth & Permissions, User Token Scopes, add `channels:history`, `groups:history`,
   `im:history` and `mpim:history`, then Install to Workspace and Allow. Seti needs no token from
   this app, so do not copy one anywhere.
3. Under Basic Information, copy the Signing Secret.
4. In Seti, Settings, Channels, New, Webhook, pick Slack, create it and paste the Signing Secret.
   Copy the URL it shows. The webhook needs no subscriber for replies.
5. In the Slack app, turn Event Subscriptions on and paste the URL as the Request URL; Slack checks
   it at once. Under Subscribe to events on behalf of users, add `message.channels`,
   `message.groups`, `message.im` and `message.mpim`, save, and reinstall if Slack asks.
6. On the webhook's card in Seti, turn on Threads in the Replies row.

A reply written before step 5 never arrives: Slack does not send old messages. User events send
Seti every message in the conversations you belong to, up to the webhook's 60 deliveries a minute.

Seti shows Slack channels and people by name, as `#deploys` or `Dana`, wherever it would show an
id: Slack alerts for the EA, thread replies, the permission request for a Slack send, its row in
the transcript and the audit log's summary. It learns a name only where Slack itself states it and
no message author can write it: a person's own profile on a message the webhook delivers while a
thread switch is on, and the names the Slack MCP server lists beside ids when an agent reads a
channel, a thread or a profile, searches channels or people, lists your channels or a channel's
members, or writes a draft. A topic, purpose, title or message is never read for names, and a
label inside a message, such as `<#C0123|deploys>`, may show where that message is shown but is
never learned. An id Seti has not seen named reads "name not known" until an agent's call states
it, and the request and transcript update at once when it does. On such a request, Look up denies
the send and asks the agent to read that channel or person first and send again. When you edit a
Slack send before allowing it, each channel or person id shows its name under the field and
follows your edit, and the message field lists whom it mentions. A permission request says when a
name was last seen if that was over 30 days ago. Seti holds no Slack token for
this.

To fill the names in one go, ask any agent with the Slack MCP server: "Run slack_list_user_channels
with types public_channel,private_channel,im,mpim, format full and limit 200, follow every next
cursor, and tell me how many you found." Its answer names each of your channels and the people you
message beside their ids. The `names_only` and `ids_only` formats leave out one or the other, so
Seti learns nothing from them.

While both switches are off, the Slack webhook works exactly as before. Once you turn one on,
`app_mention` and other events still reach its subscribers, such as the EA's inbox, but a `message`
event reaches them only when the webhook's filter keeps it, or, without a filter, when it mentions
you. Other messages are recorded as ignored, so subscribing to message events does not flood the
EA. A filter that returns `true` sends every message on, as before.

### WhatsApp

Seti works with WhatsApp through [whatsapp-mcp](https://github.com/verygoodplugins/whatsapp-mcp).
That project has two parts: a Go bridge, which holds your WhatsApp session, and an MCP server,
which gives agents tools to read chats and send messages. Seti treats an MCP server as WhatsApp
when both of these hold:

- It is a stdio server in the user scope of your Claude Code config.
- Its command or arguments contain `whatsapp`, and Host is on for it (see
  [An MCP server that needs your machine](#an-mcp-server-that-needs-your-machine)).

A send through such a server then asks you in plain words and names the chat (PERM-20). Seti
learns chat names from the chat lists the server's tools return (PERM-29).

Replies reach agents through the bridge's webhook:

1. In Seti, open Settings, Channels, New, Webhook, pick Seti signature and create it. Copy the URL
   and the secret.
2. Set the bridge's `WEBHOOK_URL` to that URL. The bridge must send the secret as
   `Authorization: Bearer <secret>`.
3. On the webhook's card, turn on Chats, Groups or both in the Replies row. Both start off.

Each message arrives as one JSON POST. Seti reads these fields:

| Field                                      | Required | Holds                                                                    |
| ------------------------------------------ | -------- | ------------------------------------------------------------------------ |
| `chatJID`                                  | yes      | The chat: `<number>@s.whatsapp.net`, `<digits>@lid` or a group's `@g.us` |
| `sender`, `content`, `messageId`           | yes      | Who wrote, the text, and the message id                                  |
| `isFromMe`                                 | yes      | `true` for your own account's messages, which Seti skips                 |
| `senderName`, `chatName`, `quotedIsFromMe` | no       | Names to show, and whether a group reply quotes one of your messages     |

Seti also skips any payload that has an `eventType`, such as a reaction.

### Webhook filters

A filter is a short piece of JavaScript that runs on each verified delivery before any subscriber
or the EA sees it, for when a webhook sends more than you want (CHN-32). Add, in the Filter row of
the webhook's card, opens the editor with the full contract under Filter API. The function gets the event as
the sender produced it: `event` (such as `issue.create`), `action`, `title`, `link`, `detail`,
`headers` (a few that name the event, such as `x-github-event`; never a signature or token) and
`payload`, the parsed body. It returns `false` or `null` to drop the delivery, `true` to keep it,
or an object that replaces any of `event`, `title`, `link` and `detail`. It may be async, and
`log(...)` writes lines that Test shows.

Drop Linear issue events that are not assigned to you, where `ME` is your Linear user id (the
`id` that Linear's GraphQL query `{ viewer { id } }` returns):

```js
const ME = 'your-linear-user-id'

export default function filter({ event, payload }) {
  if (!event.startsWith('issue')) return true
  return payload.data?.assigneeId === ME
}
```

Keep only failed GitHub check runs, with a title that says which:

```js
export default function filter({ event, payload }) {
  if (event !== 'check_run.completed') return false
  const run = payload.check_run
  if (run.conclusion !== 'failure') return false
  return { title: `${run.name} failed in ${payload.repository.full_name}`, link: run.html_url }
}
```

Test runs the code as edited against the newest 20 deliveries and, optionally, a request pasted
under Sample, and shows for each whether it would be kept, changed, dropped or fail, with the log;
it stores and sends nothing. The switch beside Filter turns the filter off without losing the
code, and clearing the code and saving removes it.

The card shows what the filter did over the last 24 hours. Activity marks a dropped delivery as
`filtered out` and one the filter reshaped as `changed by filter`. A filter that throws, runs past
its second, uses more than 32 MB or returns anything else never loses a delivery: the delivery goes
on unchanged, Activity says `filter failed` with the error, and after three failures in a row the
card shows a warning until a run succeeds or the code changes. The EA, after your yes, and agents
at Seti control Full may write a filter, as they may a poller script without secrets; every change
is in the audit log with a hash of the code, and `update_channel` and `test_channel_script` carry
the same contract for them.

### Pollers

New, Poller starts from a template that stays a plain script to edit: Blank is Seti's own, and
HTTP JSON and RSS/Atom feed come from the bundled Poller templates mod. A poller keeps its own copy
of the script, so turning that mod off stops no poller.

```js
export default async function poll({ fetch, parseFeed, log, state, since }) {
  const res = await fetch('https://api.example.com/items', {
    secretHeaders: { Authorization: 'Bearer {{my_token}}' },
  })
  const data = await res.json()
  return data.items.map((item) => ({ key: String(item.id), title: item.name, url: item.url }))
}
```

The script returns an array of items, or `{ items, state }` to keep up to 16 KB of JSON for the
next run. An item has `key` (required, a stable id) and optionally `title`, `kind`, `url`, `body`
or `summary`, `fields` (an object) and `fingerprint`. It runs with no Node APIs, files,
environment, timers or CLIs, only what it is given (CHN-12):

- `fetch(url, init)` takes `method`, `headers`, `body`, `secretHeaders` and `secretQuery`, and
  returns `status`, `ok`, `url`, `headers.get()`, `text()` and `json()`. It reaches hosts on the
  sandbox allowlist plus the poller's extra hosts on public addresses. Parsed JSON takes several
  times its text size, so a script that runs out of memory should keep less.
- `secretHeaders` and `secretQuery` take templates such as `'Bearer {{my_token}}'`. Seti fills in
  the connections the poller may use, by name, and the Default credential's GitHub tokens, sends
  them only to the origin the script named, and shows the script `[secret]` in their place.
- `parseFeed(text)` reads RSS 2.0, RSS 1.0 or Atom into entries with `id`, `title`, `link`,
  `summary`, `published` and `updated`.
- `log(...)` keeps up to 50 lines per run, and `since` is the time of the last good run.

The first good run is a baseline (CHN-17). After it a new key reports the item's kind or `new`, a
changed fingerprint `<kind>.changed` with the fields that changed, and, with Report gone items on,
a key a complete run no longer returns `<kind>.gone`. The fingerprint is the item's own, else a
hash of the fingerprint fields set on the poller, else a hash of the whole item. A key unseen for
30 days, or past the newest 10,000, counts as new if it comes back, and a run with unusable items
reports nothing as gone. Runs are kept 30 days, the latest 50 with their logs. The limits are
`poller_limits` in [Appendix A](protocol.md#appendix-a-reference-constants), plus a jitter under 5
seconds on each interval and 10% on backoff.

The card shows the status (pending, ok, erroring, failing, paused), the last and next run, recent
runs with their logs, Poll to run now, a pause switch, and Edit, whose Test run executes the script
once and shows its items, notes, log and error without storing or reporting anything.

### Schedule

The Schedule tab lists the coming runs of pollers, reminders and the EA's follow-ups for the next
24 hours, 7 days or 30 days, grouped by day in your timezone; a channel with more than 6 runs in a
day shows as one line with the count. Interval runs are projected from the stored next run, so a
poller's real runs differ by its jitter and move back while it backs off. The EA and agents read
the same with `list_channels` and `upcoming`.

## Upgrading

```sh
seti upgrade --check     # the latest release and its upgrade notes
seti upgrade             # or: seti upgrade --version 0.2.0
```

Releases follow semantic versioning, and each one's notes start with upgrade notes when a change
asks something of you, such as a long migration or a setting to flip. Read them with
`seti upgrade --check` or in `CHANGELOG.md`.

Seti also tells you itself. A release install checks the repository it came from at start, every
six hours while a page is open, and when you open Settings, About, at most once every 15 minutes.
Each check tells the release host this install's address; `SETI_UPDATE_CHECK=off` in `seti.env`
stops it, and About then says "Update checks are off". When a newer release is out, a
status item names it (under More on a phone) and says when it has upgrade notes, and Settings,
About shows its upgrade notes, features and fixes. Dismiss there hides the notice until the next
release. [Security](security.md#how-a-release-install-looks-for-a-newer-release) lists what the
check sends.

Where Seti runs from a release as `seti.service` under systemd, which `scripts/install.sh --service`
sets up, About also shows Update. It asks first: the release's upgrade notes come at the top, then
how many agents are in the middle of a turn. A browser signed in with a passkey confirms with the
passkey once more. Update then runs `seti upgrade --version <x.y.z>` for the release Seti's own
check found, in a systemd user unit of its own (`seti-upgrade.service`) that outlives the restart,
so every step below is the command's. The page shows each step, reconnects by itself while Seti
restarts, and ends with "Seti is now X.Y.Z" or with where Seti stayed and the end of the output; a
failure stays on screen until you dismiss it. Agents in the middle of a turn are cut off at the
restart and resumed once Seti is back, as after any restart. The output and exit status stay in
`~/.seti/upgrade/` until the next Update, and `journalctl --user -u seti-upgrade.service` shows
the unit. The result also says how the download was verified: against its build attestation when
`gh` is installed and signed in for your user, otherwise by its checksum only. If the upgrade fails
and its own rollback fails too, Seti is down and the page cannot help: on the host, run
`seti rollback`, and `journalctl --user -u seti-upgrade.service` shows why. On a clone, on a Seti
started with `scripts/start.sh`, and with `SETI_UPDATE_CHECK=off`, About shows the command instead
and says why.

With `SETI_ELASTIC_SCOPES=1` on the execution host, agents share best-effort memory protection from half of host RAM, bounded by configured soft caps. Hard CPU, RAM and swap limits stay unchanged.

To avoid interrupting active agents, run `seti upgrade --wait-idle 300` (or
`scripts/upgrade.sh --wait-idle 300` for a clone). This checks for running turns,
subagents and background commands before a disruptive restart. Older servers
only report turns and subagents. A split node running the same build can keep
working while the control service restarts. Busy agents after the timeout give
exit code 75. If the check fails, the upgrade also stops. A release keeps its
previous target and a clone leaves the new build on disk with the old process
running. Retry a deferred clone upgrade with `--force --wait-idle 300` once idle. For a read-only check, use `scripts/wait-for-idle.sh 0`. These checks
are snapshots. New work can start between the check and the restart.

With **Resume after restart** enabled, eligible interrupted turns stay queued
until dispatch, even if another restart interrupts startup. Background commands
and subagents do not survive a restart of the process that runs the sessions. An
idle agent that had some gets one message that names them, so it can start again
what it still needs. An agent that waits on you reads it with your answer.

On a release install, `seti upgrade`:

1. Downloads the release into `~/seti/releases` beside the running one and checks it against its
   `SHA256SUMS` (and its attestation when `gh` can check it). The running Seti is untouched.
2. Installs its production dependencies, and the EA's when the EA is set up. When that fails, it
   stops and Seti keeps running the release it ran.
3. Dumps the database to `~/.seti/pg-dumps/seti-<time>-<previous version>.pgdump`, owner-only,
   keeping the newest 10 of its own dumps.
4. Points `~/seti/current` at the new release in one rename, and rewrites the units the installer
   wrote so they follow changes to `deploy/`.
5. Restarts `seti.service` and `seti-ea.service`; a separate node restarts only when what it runs
   changed. Seti applies new migrations as it starts.
6. Runs `deploy/health-check.sh`: ping, a refused call without the token, an accepted one with it.
   It waits up to three minutes for the ping, or until the service has crashed five times.
7. Runs the launch canary: the running Seti starts the runtime with `--version` in the sandbox of
   one idle agent of each sandbox shape, as its next turn would get it, with no model call. A host
   without a sandbox and a Seti with no idle sandboxed agent pass; an agent that cannot start fails.
8. Keeps the newest three releases for `seti rollback` and removes older ones.

When the health check or the launch canary fails, it goes back to the previous release by itself,
but only when that release knows every migration in the database: a migration that ran is never
undone. When the new release has migrated the database, Seti stays on it and the message shows the
commands that restore the dump taken in step 3. To go back then, stop Seti, restore the dump into a
new database, swap the two by name, and run `seti rollback --force`. The current database stays,
renamed, until the restored one runs; a restore that fails leaves the new database empty and stops
before the swap. For the default database:

```sh
systemctl --user stop seti.service seti-ea.service
psql -X -d 'postgresql:///seti?host=/var/run/postgresql' -c 'CREATE DATABASE "seti_restored"'
pg_restore --no-owner --single-transaction -d 'postgresql:///seti_restored?host=/var/run/postgresql' ~/.seti/pg-dumps/<dump>
psql -X -d 'postgresql:///postgres?host=/var/run/postgresql' \
  -c 'ALTER DATABASE "seti" RENAME TO "seti_before_restore"' -c 'ALTER DATABASE "seti_restored" RENAME TO "seti"'
seti rollback --force
psql -X -d 'postgresql:///postgres?host=/var/run/postgresql' -c 'DROP DATABASE "seti_before_restore"'
```

Restoring over the current database instead, with `pg_restore --clean`, leaves the newer release's
tables behind, and a later `seti upgrade` then fails to start. When the database has pgvector and
`pg_restore` stops at `CREATE EXTENSION vector`, create it in the new database as a superuser
(`sudo -u postgres psql -d seti_restored -c 'CREATE EXTENSION vector'`) and run `pg_restore` again.

`seti rollback` makes the same check: it goes back to the release that ran before when that
release fits the database, and otherwise prints these commands for the newest dump taken while that
release ran. `--no-restart` only
installs and switches; `--no-backup` skips the dump. Without systemd, `seti upgrade` switches the
release and tells you to restart `scripts/start.sh`.

### Upgrading a clone

A clone, from `--channel main` or `git clone`, upgrades with `~/seti/scripts/upgrade.sh`. Settings,
About says when main has commits the running version lacks, lists what changed, and shows this
command. It refuses a checkout with local changes, fetches `origin/main` (`--ref` picks another),
fast-forwards to the new commit, runs `pnpm install --frozen-lockfile` and `pnpm build` (and
`uv sync` when the EA is set up), then backs up, restarts, checks health and runs the launch
canary as above. When the build, the health check or the canary fails, it rebuilds and restarts the
previous commit and prints the commands that restore the dump. The UI is built beside `ui/dist`
and swapped in whole once complete, so open pages keep working during the build. It works the same
from a separate detached worktree, such as a live instance beside a development clone, and with
units you wrote yourself, which it restarts but never rewrites.

### Database shape

Seti's migrations are tested on databases filled to the shape of real installs, so an upgrade
meets rows like yours before it reaches you. `seti db shape` describes your database for that
without any of its data:

```sh
seti db shape                          # writes ~/.seti/db-shape-<yyyy-mm>.json
seti db shape --out ./db-shape.json    # or the file you name
```

It reads the database in one read-only snapshot while Seti runs, writes one JSON file readable only
by you, prints a line such as "181 tables, 3 values outside Seti's words, counted only" and sends
nothing anywhere. The file gives the migration version, the month, and per table of Seti's schema
the row count and, per column, the type, the share of nulls, distinct counts, byte lengths, time
formats, number ranges as powers of ten, JSON keys and how many rows point at each parent row. A
value appears only when it is one of Seti's own words in a column Seti fills from a fixed list, such
as a kind or a status, and never in a name, handle or branch;
[Security](security.md#database-shapes) states the rule. Sharing the file, by attaching it to an
issue or adding it in a pull request, is your choice; read it first.

## Uninstalling

```sh
systemctl --user disable --now seti.service seti-ea.service cloudflared.service
rm -f ~/.config/systemd/user/{seti,seti-ea,cloudflared}.service
systemctl --user daemon-reload
dropdb seti                        # deletes every task, transcript and setting
rm -f ~/.local/bin/seti            # the seti command
rm -rf ~/.seti ~/seti              # data, secrets, agent worktrees, releases or the clone
```

Keep `~/.seti/credentials/secret-key` and a database dump if you might come back. Optional system
pieces stay installed: `sudo systemctl disable --now seti-redis@$USER`, `sudo rm
/etc/apparmor.d/bwrap`, `sudo loginctl disable-linger $USER`, and the apt packages. `~/work` holds
the checkouts older agents made; delete it once nothing there matters.

## Troubleshooting

Start with the doctor. It checks Node, pnpm, uv, the build, the secrets (by size and mode, never
their values), PostgreSQL and migrations, Redis, the sandbox, memory and CPU caps, Claude Code and its
login, `gh`, the ports, the units and the EA keys, and prints a fix under each problem. While Seti
runs, it ends with the launch canary, which the installer runs last too: Seti starts the runtime in
the sandbox of one idle agent of each sandbox shape and reports whether it started. `seti roots
move` runs the same check on each agent it moved. It exits with 1 when Seti cannot work or an agent
cannot start.

```sh
seti doctor
```

The running Seti makes the same checks, so a phone needs no shell: Home lists only what the
install still needs, such as a Claude login, push on a device or the first agent, each with a
button to the page that fixes it, and Health lists Doctor with every check and its fix (RES-44 in
[the protocol](protocol.md#15-resilience)). Until the first agent starts, the list is a card at
the top of Home; after that, a caution sign beside Home's title opens it. The list goes away once
nothing is missing, or when you dismiss it, until something new is missing. Fixes that need the
host open a terminal from Doctor.

| Symptom                                                                 | Fix                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Agents fail to start: `bwrap cannot create user namespaces`             | Ubuntu 23.10+ restricts them; run the installer again, which adds the AppArmor profile below                                                                                                                                                                                                                                   |
| The status bar shows `Agents cannot start`                              | Its hint names the agent and the sandbox error; `seti roots verify <id>` checks a moved agent and `seti doctor` runs the check again                                                                                                                                                                                           |
| `seti.service` restarts in a loop                                       | `journalctl --user -u seti.service -n 100`; a missing credential or a bad setting is named in the first error                                                                                                                                                                                                                  |
| `Seti needs Node.js 24`                                                 | It lists each Node it found or skipped, and why, and the command that fixes it. It looks in `seti.service`, nvm, then PATH, and searches PATH only while `seti.service` records no Node. It never runs a `node` in a home folder other than `~/.nvm` and `~/.local/bin`, nor one that it or its folder lets another user write |
| `Seti needs the credential ...`                                         | Run `scripts/install.sh` again; it creates missing secrets and never overwrites one                                                                                                                                                                                                                                            |
| `role "<you>" does not exist` or `permission denied to create database` | `sudo -u postgres createuser --createdb "$USER"`                                                                                                                                                                                                                                                                               |
| The browser shows `Unexpected Host header`                              | Open `http://seti.localhost:3006`, or set `SETI_PUBLIC_URL` to the proxy's origin                                                                                                                                                                                                                                              |
| `Cross-origin request` on every save behind a proxy                     | `SETI_PUBLIC_URL` must match the address bar exactly                                                                                                                                                                                                                                                                           |
| Seti stops when you log out                                             | `sudo loginctl enable-linger "$USER"`                                                                                                                                                                                                                                                                                          |
| `No Claude login found`                                                 | `claude`, then `/login`; or `claude setup-token` and paste the token in Settings, Credentials                                                                                                                                                                                                                                  |
| PRs never show up                                                       | `gh auth login`                                                                                                                                                                                                                                                                                                                |
| Port 3006 is taken                                                      | Set `SETI_PORT` in `~/.seti/seti.env`, or run the installer with `--port`                                                                                                                                                                                                                                                      |
| macOS: every agent fails to start                                       | bubblewrap is Linux-only; with the sandbox off, agents can read your home and Seti's data                                                                                                                                                                                                                                      |
| Doctor: `memory caps only: the user manager has no cpu controller`      | Add `Delegate=cpu cpuset io memory pids` in a drop-in for `user@.service`                                                                                                                                                                                                                                                      |

### Sandbox

Ubuntu 24.04 restricts unprivileged user namespaces, which bubblewrap needs. When
`sysctl kernel.apparmor_restrict_unprivileged_userns` prints `1`, the installer adds this profile;
by hand:

```sh
sudo tee /etc/apparmor.d/bwrap >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/bwrap
bwrap --unshare-user --unshare-pid --unshare-net --ro-bind / / --dev /dev --proc /proc true && echo sandbox ok
```

Tools in the sandbox trust the egress proxy's CA through `SSL_CERT_FILE`, `NODE_EXTRA_CA_CERTS`
and the system bundle. Chromium and Chrome, Playwright's and the Playwright MCP server's included,
read an NSS database instead: with `certutil` on the host (`sudo apt-get install libnss3-tools`,
then restart Seti), each sandbox gets one at `~/.pki/nssdb` at its next start, and pages on hosts
where the proxy adds a credential load with no certificate error and no `ignoreHTTPSErrors`.
Without it those pages fail with `ERR_CERT_AUTHORITY_INVALID`; `seti doctor` says when
certutil is missing. [Security](security.md#the-egress-ca-inside-a-sandbox) has what the sandbox
sees.

Host network, a per-agent switch that runs the sandbox on this machine's network, needs Landlock
network rules (Linux 6.7 or later, with `landlock` in the kernel's `lsm=` list) and `python3` in
`/usr/bin`. Without them the switch reads "Not on this machine" and `seti doctor` names what is
missing; see [Security](security.md#host-network).

An agent fails to start when the sandbox does not work; it never falls back to running
unsandboxed. An older agent with home folders may keep worktrees in its private home that the host
cannot see, so run `git worktree prune` in a main checkout only when no such agent works on it.

## Why there is no Docker image

Every agent runs in bubblewrap with its own user, PID and network namespaces inside a systemd scope
that caps its memory and CPU. In a container, bubblewrap needs unprivileged user namespaces, which
Docker's default seccomp and AppArmor profiles block, and the caps need a systemd user manager
inside it; making both work takes `--privileged` or its equivalent, which trades the container's
isolation away. The native install is the supported path. PostgreSQL can still run in a container:
pass its URL with `--database-url`.

## Manual install

The installer automates these steps; do them by hand on a machine it does not cover.

```sh
sudo apt-get install postgresql bubblewrap socat openssl util-linux openssh-client git gh curl \
  build-essential python3 jq ripgrep fd-find libnss3-tools
sudo apt-get install --no-install-recommends poppler-utils ffmpeg librsvg2-bin \
  libreoffice-writer-nogui libreoffice-calc-nogui libreoffice-impress-nogui   # optional: share previews
sudo -u postgres createuser --createdb "$USER"
nvm install 24 && corepack enable pnpm             # Node 24 with pnpm
curl -fsSL https://claude.ai/install.sh | bash      # Claude Code, then: claude, /login
git clone https://github.com/rickaym/seti.git ~/seti && cd ~/seti
pnpm install --frozen-lockfile && pnpm build
mkdir -m 700 -p ~/.seti && deploy/migrate-secrets.sh --no-units   # secrets, never printed
echo SETI_REDIS_URL=off >> ~/.seti/seti.env
scripts/start.sh                                    # or the units, as the installer writes them
```

`deploy/migrate-secrets.sh` also moves keys out of the `*.env` files of installs older than the
credential files; see [Security](security.md#rolling-back-past-the-secret-store).

## Development

```sh
NODE_ENV=development pnpm start
```

Development mode creates its own secret store key and local tokens in `~/.seti/dev-credentials`;
sign in with `~/.seti/dev-credentials/local-token-user`.

| Command            | What it does                                          |
| ------------------ | ----------------------------------------------------- |
| `pnpm dev:server`  | API with reload on :3006, in development mode         |
| `pnpm dev:ui`      | Vite on :5173, proxying `/api` to :3006               |
| `pnpm check`       | format, text, types, lint, knip, tests, EA checks, UI |
| `pnpm e2e`         | Playwright suite, after `pnpm build`                  |
| `pnpm screenshots` | Retakes the README screenshots from seeded demo data  |
| `pnpm seti:doctor` | Checks this machine and the install                   |

Tests clone a template database per test file on the local PostgreSQL (or the server
`SETI_TEST_DATABASE_URL` names) and drop it afterwards; the e2e suite starts its own Seti per
worker with a scratch home, database and tokens. Neither touches a running instance.

To run a second instance next to a live one, give it its own home, port and no shared Redis. A
different `SETI_HOME` gets its own database, named after that directory:

```sh
NODE_ENV=development SETI_HOME=/tmp/seti-scratch SETI_PORT=3106 SETI_REDIS_URL=off pnpm start
```

## Where data lives

| Path                         | Contents                                                        |
| ---------------------------- | --------------------------------------------------------------- |
| `~/.seti/credentials/`       | Service secrets, one 0600 file each                             |
| `~/.seti/dev-credentials/`   | The same for development and test runs                          |
| `~/.seti/seti.env`, `ea.env` | Non-secret settings of Seti and the EA                          |
| `~/.seti/pg-dumps/`          | Database dumps `scripts/upgrade.sh` takes before a restart      |
| `~/.seti/worktrees/`         | Worktrees of agents made before agents cloned for themselves    |
| `~/.seti/archive/`           | Archived agents' folders, one bundle per archiving              |
| `~/.seti/shared-tools/`      | Published shared tools, one folder per version                  |
| `~/.seti/agents/<task>/`     | A new agent's root: `rw/` (home, /tmp, work), `files/` and more |
| `~/.seti/workspace/<task>/`  | An older agent's workspace of live Markdown files               |
| `~/.seti/sandbox/`           | Older agents' sandbox homes, /tmp and ssh-agent sockets         |
| `~/.seti/sandbox-ca/`        | The name-constrained CAs the egress proxy signs with            |
| `~/.seti/backups/`           | Encrypted database backups, unless moved in Settings, Storage   |
| `~/.seti/db-shape-*.json`    | Database shapes `seti db shape` wrote, holding no data          |
| `~/.seti/pre-credentials-*/` | Env files and units as `migrate-secrets.sh` found them          |
| PostgreSQL database `seti`   | Tasks, transcripts, PRs, channels, the audit log, sealed tokens |
| `~/.claude/projects/`        | Claude Code sessions, which Seti resumes                        |
| `~/work/`                    | One folder per older agent, holding its clones and worktrees    |

Settings, Lifecycle lists folders under `~/work` and `~/.seti/worktrees` that no agent owns and
that have not changed for 7 days, and deletes only the ones you pick.

Seti keeps `~/.seti` owner-only and tightens anything more open at startup.
