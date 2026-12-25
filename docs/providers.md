# Supported providers

TLDR: Seti runs on Linux with systemd and bubblewrap, runs Claude Code agents with a Claude
subscription login or a `claude setup-token` token, and shows pull requests from GitHub.com. Codex
and Gemini agents, the Executive Assistant (EA), remote access and messaging are optional, and each
needs its own accounts or keys, listed below. Read this page before you install: where only one
provider is supported, it says so.

| Area               | Supported                                                    | What you bring                                                  |
| ------------------ | ------------------------------------------------------------ | --------------------------------------------------------------- |
| Host               | Linux with systemd, x86_64 or arm64                          | sudo for the packages, bubblewrap, PostgreSQL 16                |
| Claude Code agents | A Claude subscription login or a setup token                 | A Claude plan                                                   |
| Codex agents       | ChatGPT, OpenAI's API or a compatible endpoint               | A ChatGPT plan with Codex access or a provider key              |
| Gemini agents      | Google's Gemini API                                          | A Google AI Studio key on a project with billing                |
| Pull requests, CI  | GitHub.com                                                   | A GitHub account and `gh auth login` on the host                |
| Remote access      | SSH port forward, a reverse proxy, or Cloudflare Tunnel      | For a phone: an https hostname with a trusted certificate       |
| Phone              | The web app on iOS and Android; an Android app you build     | The https hostname above; a JDK and the Android SDK for the app |
| Notifications      | Web Push                                                     | Nothing beyond https on a phone                                 |
| Slack              | The official Slack plugin, or a Slack client server you mark | A Slack app with a signing secret, and a public webhook URL     |
| Mail               | Google's hosted Gmail MCP server                             | Your own Google OAuth client                                    |
| WhatsApp           | The whatsapp-mcp bridge and server                           | Go, and a phone to pair the bridge with                         |
| EA chat            | An OpenAI-compatible endpoint                                | An OpenAI key, or another endpoint and its key                  |
| EA calls           | Deepgram, ElevenLabs, Cloudflare TURN                        | A key for each; TURN only for calls from other networks         |
| Other MCP servers  | Any server Claude Code can run                               | Whatever that server needs                                      |

## Host and sandbox

The server is supported on Linux with systemd. Ubuntu 24.04 on x86_64 is the reference platform,
and CI runs the installer there. Other apt-based distributions and arm64 use the same installer.
On another distribution, install the packages in [Manual install](setup.md#manual-install) with
your package manager first; the installer then warns that it has no package manager and goes on.

Every agent runs in bubblewrap with its own namespaces, inside a systemd scope that caps its
memory and CPU. Ubuntu 23.10 and later need the AppArmor profile in [Sandbox](setup.md#sandbox),
which the installer adds after asking. Without a working sandbox an agent fails to start; it never
runs unsandboxed unless the sandbox is off in Settings, Sandbox.

macOS and Windows are not supported. On macOS the installer can set up PostgreSQL and Seti starts,
but agents run only with the sandbox off, as your user, with no memory caps and no service unit.
Docker is not supported for the server either; [Why there is no Docker image](setup.md#why-there-is-no-docker-image)
explains why.

## Agent runtimes

**Claude Code** is the default runtime, and new agents, helpers the EA starts and roles without a
model run on it. A sandboxed Claude Code agent signs in with one of these:

- The Claude Code login on the host: run `claude`, then `/login`, with a Claude subscription.
- A long-lived token from `claude setup-token`, pasted in Settings, Credentials.

An Anthropic API key, Amazon Bedrock, Google Vertex AI and Microsoft Foundry are not supported for
sandboxed agents: the egress proxy sends Anthropic's API a subscription token only. When the host's
Claude Code is set up with one of these, Settings, Runtimes shows a notice. claude.ai connectors
reach agents only through the host login, not through a setup token.

**Codex** is off until you turn it on in Settings, Runtimes. Sign in with ChatGPT there or add an OpenAI API key as a
connection for `api.openai.com` in the agent's credential; see [Codex agents](setup.md#codex-agents).
Settings, Runtimes, Custom endpoints also adds an OpenAI-compatible endpoint that serves the
Responses API, whose model Codex agents can run on without an OpenAI key; Seti has not proven
such a model (RT-17 in [the protocol](protocol.md#35-runtime)).

**Gemini** is off until you turn it on in Settings, Runtimes. It needs a Gemini API key from Google
AI Studio as a connection for `generativelanguage.googleapis.com`; see
[Gemini agents](setup.md#gemini-agents).

Seti offers a model only once it passed the [model proof](model-proof.md). Claude Code is the fixed
default runtime, so an install with only Codex or Gemini picks a model each time it starts an agent
by hand, and cannot start agents from the EA or from a role without a model.

Agents inherit the host's Claude Code configuration, read-only: `~/.claude/settings.json` with its
hooks, `CLAUDE.md`, skills, agents, commands, plugins and output styles, and the MCP servers of your
user config. Codex agents read the same `CLAUDE.md` and skills. Your agents therefore behave as your
own Claude Code does, and a hook that calls a program outside the sandbox fails inside it.

## Pull requests and CI

Pull requests, CI runs and review threads come from GitHub.com, read with the host's `gh` login.
Agents push with a GitHub token in their credential (Settings, Credentials). GitHub Enterprise
Server, GitLab, Bitbucket and other forges are not supported: agents can still push to them with
their own credentials, but Seti does not show those pull requests or hand their CI results back.

## Remote access and the phone

Seti listens on `127.0.0.1` only. From another computer, an SSH port forward needs nothing else.
A phone needs Seti on an https address: passkeys, Web Push, the iOS Home Screen app and the
Android app all depend on it. [Exposing Seti remotely](setup.md#exposing-seti-remotely) covers a
reverse proxy and Cloudflare Tunnel with Access.

`SETI_PUBLIC_URL` takes a bare https origin on a dotted hostname without a port. Seti does not
check that the name resolves on the internet, so a name on a private network works when every
device you use trusts its certificate; a tailnet's https name is one such option. Passkeys need a
hostname, not an IP address. Share links and webhooks still need public addresses, which
[Separate public hostnames](setup.md#separate-public-hostnames) adds beside a private one.

On iOS, Seti is a web app you add to the Home Screen ([iPhone and iPad](ios.md)). On Android, Seti
works in Chrome and installs as a web app. The Android app with home screen widgets is not offered
as a download: build it from source with a JDK and the Android SDK, as
[android/README.md](../android/README.md) describes, and enter its package and certificate under
Self-built app in Settings, Sign-in.

Notifications use Web Push with keys Seti generates itself, so they need no Firebase, ntfy or
other account.

## MCP servers and messaging

Any MCP server Claude Code can run works with Seti. Every call to a server Seti does not recognise
counts as one that acts on the outside world unless its tool name or its MCP annotations show that
it only reads, so it asks you unless a rule allows it, and its request shows the generic card with
the call's fields.

Seti recognises four messaging servers by where they connect, not by their name, and gives their
calls more:

| Recognised as | Which server                                                                     | What Seti adds                                                                   |
| ------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Slack         | The official Slack plugin, or any server declared at an https URL on `slack.com` | Thread following and reply routing, channel and people names, the message editor |
| Slack client  | A stdio server offering the slack-mcp-server tools that you mark as your Slack   | The same as Slack                                                                |
| Gmail         | Google's hosted Gmail MCP server at `gmailmcp.googleapis.com`                    | The email card (To, Cc, Subject, body) and mail reply following                  |
| WhatsApp      | A stdio server whose command names `whatsapp`, with Host on                      | Chat names, the message editor, and reply routing through the bridge's webhook   |

A server counts only when it is declared in the user scope of your Claude Code config
(`claude mcp add --scope user`) or by an installed plugin. The same service in project or local
scope, or as a claude.ai connector, is not recognised, and neither is any other Slack, mail, chat
or SMS server, such as Outlook, Telegram, Discord or Microsoft Teams. Its sends ask you like any
outward call, and nothing follows the threads they start.

A held send of a server Seti does not recognise still gets the message card when Seti can read it
with confidence from what the tool declares and what the call sets: a name or description that
says it sends, exactly one text argument that holds the message, and at least one argument that
names who receives it. The card names the recipient and the server, lets you edit the message in
place, shows an email's To, Cc and Subject when the send has a subject and goes to an address, and
says "Read as a message to ...; Seti does not know this server". A call Seti reads only partway,
such as a send with no recipient argument or with two arguments that could hold the message, keeps
the generic card with a line that says why. The reading only changes how a held call looks; the
call is held by the same rules either way.

For any server with a tool that sends, recognised or not, Settings, Permissions offers a starter
set of rules derived from its tools and annotations: reads allowed, sends reviewed and deletes
asked. Seti applies it only when you tap Apply, and offers none for a server you already have rules
for.

### Command-line senders

Agents can also send through a command-line tool, such as a WhatsApp or mail CLI. Add an Ask rule
for the command in Settings, Permissions, such as `Bash(chat-cli send:*)`: the rule holds every
send for you, and marks the command as a sender. When the command is one plain call whose flags
name the message and the recipient (`--message`, `--body`, `--text` or `-m`; `--to`, `--chat`,
`--phone` and the like), its request shows who it goes to and lets you edit the message in place.
The edit rewrites only that argument. A command that pipes, substitutes, keeps its message in a
file or uses flags Seti does not read shows as written with a line that says why.

### Slack

Install the official Slack plugin in Settings, Plugins, or add a Slack client server in the user
scope and pick Slack client under Treat as beside it in Settings, MCP servers. Any other Slack,
mail or chat server of the user scope can be treated as Slack, mail or WhatsApp there too: you
confirm what each of its tools does and which arguments hold a send's recipient and message.
Replies to agents' messages reach them only through a Slack webhook, so you also need:

1. A Slack app of your own with the history scopes and its signing secret.
2. A Slack webhook in Settings, Channels, at a URL Slack can reach from the internet.

[Slack thread replies](setup.md#slack-thread-replies) has the steps. Seti holds no Slack token.

### Gmail

The email card and reply following work only with Google's hosted Gmail MCP server. It signs in
with an OAuth client of your own:

1. In Google Cloud, create an OAuth client of type Web application, not Desktop app, and add
   the Redirect URI the server's card shows in Settings, MCP servers to its authorized redirect
   URIs, exactly as shown.
2. Add the Gmail server from the catalog in Settings, MCP servers, with that client's id and
   secret, and Sign in on its card. That sign-in is the host's, which Seti uses to read the threads
   agents follow.
3. Turn on Mail replies on the Channels page. It starts off.

Seti reads only the Gmail threads its agents started, and only while Mail replies is on
(THR-11 and THR-12 in [the protocol](protocol.md#10-inbound-events)). Another mail server's sends
get the email card when Seti can read them as messages, as above; none gets reply following.

### WhatsApp

Seti works with [whatsapp-mcp](https://github.com/verygoodplugins/whatsapp-mcp): a Go bridge that
holds your WhatsApp session, and an MCP server that gives agents its tools. Build and pair the
bridge as that project describes, add its MCP server in the user scope, turn on Host for it, and
create a Seti signature webhook for the bridge's `WEBHOOK_URL`, as [WhatsApp](setup.md#whatsapp)
describes.

The stock bridge sends Seti every message of every chat. Seti writes the chats agents follow to
`whatsapp/watched.json` under its home (THR-16), but the stock bridge does not read that file, so
narrow what reaches agents and the EA with a [webhook filter](setup.md#webhook-filters).

## Executive Assistant

The EA is optional, and Seti works without it. It runs on the same host and needs:

- **A language model** on an OpenAI-compatible endpoint: OpenAI itself, or another endpoint in
  `EA_LLM_BASE_URL` such as Azure ([Another model endpoint](setup.md#another-model-endpoint)).
  The think tool and translations of fixed lines use the Responses API, so an endpoint that offers
  only Chat Completions loses both. The default model takes `EA_REASONING_EFFORT=none`; with another
  model, set `EA_REASONING_EFFORT=default` or an effort the model accepts.
- **Deepgram** for speech to text and **ElevenLabs** for speech, for calls only.
- **Cloudflare TURN** keys for calls from another network, such as mobile data. Without them calls
  use public STUN only and work on the same network. No other TURN server is supported.

Calls run in the browser over WebRTC; there is no phone number to call. The wake phrase uses an
English wake word model downloaded at install. Search by meaning sends text to the
[embeddings endpoint](setup.md#embeddings-endpoint) set in Settings, EA, Search, or to OpenAI with
the host's OpenAI key, and needs [pgvector](setup.md#pgvector); without either, it searches by words
only. The EA's endpoint, model and keys are set in files on the host
(`~/.seti/ea.env` and `~/.seti/credentials`), not in Settings.

## Not supported today

- Agents on an Anthropic API key, Bedrock, Vertex AI or Foundry.
- Starting agents from the EA or a role on Codex or Gemini alone, without Claude Code.
- Pull requests and CI from any forge but GitHub.com.
- An Android app to download.
- Thread following, the message editor or names for messaging servers other than the four above.
- A WhatsApp bridge that forwards only the chats agents follow, out of the box.
- Mail reply following outside Gmail.
- A TURN relay other than Cloudflare's, and EA settings on a phone.
- A server on macOS, Windows or in Docker.

## Integration setup

Settings, Integrations brings the existing Gmail, Slack and WhatsApp setup controls together.
A configured server is not proof of a valid session. The last inbound event records past delivery.
Slack still needs the webhook for replies. WhatsApp still needs a paired local bridge and its MCP
command. Enabling Host does not install or pair that bridge.

### Save a Gmail attachment

1. Connect the official Gmail server in Settings, Integrations. Google must allow the Gmail API
   to read the message. An MCP sign-in alone may lack that scope.
2. Turn on Gmail attachments. Only a user can enable this bundled mod.
3. Give the agent Self or Full Seti control. Enable the Gmail MCP server explicitly for the agent
   or its credential. A server enabled by default alone does not grant attachment access.
4. Ask the agent to read the message and save the attachment in the same turn. It can call
   `mod_gmail-attachments_list` with the server name and message ID, then
   `mod_gmail-attachments_save` with the returned attachment reference.

The Linux host saves each file under the agent workspace in Downloads/Gmail, up to 25 MiB per
file. Duplicate names get numbered. Names and files come from outside Seti and must be treated
as untrusted. The result gives the relative path, byte count, type and SHA-256 digest.
Existing files remain after the mod is disabled. Start a fresh session if the runtime cached
its tool list before the mod was enabled.
