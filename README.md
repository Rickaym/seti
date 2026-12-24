<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/banner-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/banner-light.svg">
    <img alt="Seti" src="docs/banner-light.svg" width="100%">
  </picture>
</p>

<p align="center"><b>A self-hosted control room for your coding agents.<br>See what needs you, answer it in a tap or out loud, and let the rest keep shipping.</b></p>

<p align="center">
  <a href="docs/setup.md">Setup</a> &middot;
  <a href="docs/security.md">Security</a> &middot;
  <a href="docs/providers.md">Providers</a> &middot;
  <a href="docs/mods.md">Mods</a> &middot;
  <a href="docs/protocol.md">Protocol</a>
</p>

<p align="center">
  <a href="https://github.com/rickaym/seti/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/rickaym/seti/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/rickaym/seti/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/rickaym/seti"></a>
  <a href="LICENSE"><img alt="Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <img alt="Linux" src="https://img.shields.io/badge/server-Linux-555">
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/agent-dark.webp">
  <img alt="An agent's page: the agent list with three agents under Needs you on the left, the agent's chat with CI results waiting for its next turn in the middle, and the side drawer showing the diff of the retry it wrote" src="docs/screenshots/agent-light.webp" width="100%">
</picture>

Seti runs [Claude Code](https://github.com/anthropics/claude-code),
[Codex](https://github.com/openai/codex) and [Gemini](https://github.com/google-gemini/gemini-cli)
agents on your own Linux machine, each in a sandbox with no keys inside, and puts all of them in
one web app that works as well on a phone as on a desktop. Every screen answers one question
first: what needs you?

## What you get

<table>
  <tr>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/requests-dark.webp"><img alt="The Requests page: a merge of a docs pull request written in plain words with its CI and review state, and a terraform apply waiting on Allow" src="docs/screenshots/requests-light.webp" width="100%"></picture>
      <br><b>Requests in plain words.</b> Every call an agent waits on, said as what it does, answered in place or from a notification.
    </td>
    <td width="50%" valign="top">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.webp"><img alt="Home: the agents that need you in a strip, a map of agents linked to their repositories, and what shipped over the last 30 days" src="docs/screenshots/home-light.webp" width="100%"></picture>
      <br><b>Home.</b> A map of every agent and what it touches, and what each one shipped.
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" valign="top" width="25%">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-agents-dark.webp"><img alt="The agent list on a phone, with three agents under Needs you, each with its reason" src="docs/screenshots/phone-agents-light.webp" width="100%"></picture>
      <br><sub>Triage on a phone</sub>
    </td>
    <td align="center" valign="top" width="25%">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-request-dark.webp"><img alt="A request to merge a docs pull request on a phone, with Yes, Always and No" src="docs/screenshots/phone-request-light.webp" width="100%"></picture>
      <br><sub>Answer with Yes or No</sub>
    </td>
    <td align="center" valign="top" width="25%">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-terminal-dark.webp"><img alt="A terminal in an agent's drawer on a phone, showing the agent's branch, its commits and the files it changed, above the Esc, Tab, Ctrl, Alt and arrow keys" src="docs/screenshots/phone-terminal-light.webp" width="100%"></picture>
      <br><sub>A terminal with a key row</sub>
    </td>
    <td align="center" valign="top" width="25%">
      <picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-ea-speaking-dark.webp"><img alt="The Executive Assistant answering aloud on a call, with captions and the list_prs tool call it made" src="docs/screenshots/phone-ea-speaking-light.webp" width="100%"></picture>
      <br><sub>Ask the EA out loud</sub>
    </td>
  </tr>
</table>

- **Needs you, first.** Only agents that cannot go on without you, each with a one-line reason,
  on the sidebar, the phone's tab bar and Android home screen widgets.
- **An agent page built for reading.** The chat sits in a reading column; a side drawer holds the
  agent's Files, Diff, Terminal and Processes and stays open as you move between agents.
- **Pull requests that come back.** CI results, previews and review threads reach the agent that
  opened the PR as its next turn.
- **One group chat.** You, the EA and every agent; an @mention reaches an agent mid-turn, and each
  agent can be muted or deafened.
- **Find anything.** Ctrl+K opens the palette; start with `?` to search every agent's
  conversation.
- **Away.** One click hands requests to Away while you are out: Hold only ever withholds, Flow
  allows every held call once except lasting access changes, while Deny rules still apply.

## Security

Agents run code on your machine, so Seti treats every agent as untrusted and starts every access
off.

- **Sandboxed by default.** bubblewrap gives each agent its own namespaces and only its own folders,
  inside a systemd scope that caps its memory and CPU.
- **No keys inside.** An egress proxy is an agent's only way out; it adds a connection's value on
  that connection's hosts only, and agents hold placeholders.
- **Permission rules you can read.** A call no rule allows waits on you as a request card that
  says what it does, such as which PR it merges and whether its CI passes.
- **Yours alone.** The server refuses the EA, agents and mods on security settings, credentials and
  secrets. An agent may only propose a change; your Allow applies it.
- **Signed in by you.** Seti listens on loopback. Passkeys and paired devices sign you in, a new
  passkey, device or sign-in is announced on every device, and any session can be revoked.
- **Audited.** Every action lands in a hash-chained audit log you can verify.

[Security](docs/security.md) has the trust model, hardening steps, where each secret lives and
what Seti does not protect. To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Channels and pollers

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/channels-dark.webp">
  <img alt="A poller of a payments provider's status page, with its schedule, the hosts it may reach, and a changed component delivered to the EA and queued for an agent" src="docs/screenshots/channels-light.webp" width="100%">
</picture>

Channels turn the services around your work into events that wake an agent or the EA, and no
model runs until one arrives.

- **Webhooks** from a catalog of senders, among them GitHub, Linear, Jira, GitLab, PagerDuty,
  Sentry, Slack, Stripe and Vercel, each signature checked; a custom sender is described as data.
- **Pollers** for services that send nothing: a small script from the HTTP JSON or RSS/Atom
  template, or a blank one, that reaches only allowed hosts with only the secrets you give it.
- **Reminders** on a schedule, and a Schedule tab that shows the next runs of all three.
- **Messaging.** Slack, mail and WhatsApp work through their MCP servers: a reply in a Slack
  thread reaches the agent that wrote there, and a send shows as a card that names who it goes to
  and quotes the message.

Each subscriber picks its events and when they arrive: now, after the current turn, or with the
next message. See [Channels](docs/setup.md#channels-webhooks-pollers-and-reminders).

## Runtimes

Claude Code agents run through your own Claude login. Codex and Gemini agents are off until you
turn them on in Settings, Runtimes, and the model pill on any agent switches its model or its
runtime from one menu. Seti offers a model only once it passed the [model proof](docs/model-proof.md).
Codex supports ChatGPT sign-in and native subagents. See [Codex setup](docs/setup.md#codex-agents)
and [how the harness works](docs/harness.md).
[Supported providers](docs/providers.md) lists what each runtime needs.

## The Executive Assistant

The EA is the hands-free way to run Seti, by voice or in chat. Call it from any browser, wake it
with "Hey Seti", and hear answers with live captions. It knows what each agent is doing, briefs you
on what changed while you were away, and holds routine news until you ask. It can allow a held
call or approve a plan only after you say yes to its read-back. The EA is optional; voice needs
Deepgram and ElevenLabs keys beside the chat model's.

## Mods

Features ship as mods you turn on and off in Settings, Mods. Seti bundles, among others:

| Mod                          | What it adds                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------- |
| Weather                      | The weather where you are, drawn into the sky bar                             |
| Rich status                  | Your meeting now or next, from your calendar, as a card above the EA          |
| Pad                          | Text pads, and a runbook of commands to paste into a terminal                 |
| Grid                         | Agents and terminals side by side in panels you drag and resize               |
| Dreaming                     | A nightly sandboxed session that tidies each agent's memory, with its log     |
| HTML preview, Previews, Draw | HTML pages, PDFs, tables and Mermaid, and Excalidraw drawings beside the code |

Third-party mods run in a locked-down sandbox with only the access you grant.
[Mods](docs/mods.md) shows how to build one.

## Quick start

On Linux with systemd (Ubuntu 24.04 is the reference), as a user with sudo:

```sh
curl -fsSL https://github.com/rickaym/seti/releases/latest/download/install.sh | bash -s -- --with-ea
```

The installer downloads the latest release, checks it against its checksums, asks before each step
that needs sudo, and starts Seti as a systemd user service on `127.0.0.1:3006` with the `seti`
command on your PATH. Leave out `--with-ea` to skip the assistant.

1. Open a new shell, then sign in to Claude Code (`claude`, then `/login`) and to GitHub
   (`gh auth login`).
2. Open `http://seti.localhost:3006`. From another machine, forward the port first:
   `ssh -L 3006:127.0.0.1:3006 <host>`.
3. Sign in with the token that `cat ~/.seti/credentials/local-token-user` prints.
4. Start an agent: say what it should do. It clones the repositories it needs.

`seti doctor` says what is missing and how to fix it, and `seti upgrade` moves to a new release.

## Documentation

- [Setup](docs/setup.md): every install option, remote access, backups and upgrades
- Codex supports ChatGPT sign-in and native subagents. See [Codex setup](docs/setup.md#codex-agents)
  and [how the harness works](docs/harness.md).
  [Supported providers](docs/providers.md): the accounts and keys each part needs
- [Security](docs/security.md): the trust model and hardening an install
- [Mods](docs/mods.md): building third-party and bundled mods
- [The SETI Protocol](docs/protocol.md): Seti's behaviour as numbered requirements, and
  [Implementation](docs/implementation.md), which maps it to the code
- [iPhone and iPad](docs/ios.md) and the [Android app](android/README.md)

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the checks, the
conventions and the security checklist.

## License

[Apache License 2.0](LICENSE). The UI shell is adapted from the Homer 11 UI; the favicon is the
[Full moon icon](https://www.flaticon.com/free-icon/full-moon_2204369) from Flaticon; the
[Catppuccin palette](https://github.com/catppuccin/palette) (MIT) and the terminal fonts
[JetBrains Mono](https://www.jetbrains.com/lp/mono/), [Fira Code](https://github.com/tonsky/FiraCode),
[Cascadia Code](https://github.com/microsoft/cascadia-code),
[IBM Plex Mono](https://github.com/IBM/plex) and
[Source Code Pro](https://github.com/adobe-fonts/source-code-pro) (SIL OFL 1.1) are used under their
licenses. The
Twemoji mod draws emoji with [Twemoji](https://github.com/jdecked/twemoji) graphics, copyright
Twitter, Inc and other contributors, licensed under
[CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/); `mods/twemoji/LICENSE` has the details.
Terminals draw icons with [Symbols Nerd Font](https://github.com/ryanoasis/nerd-fonts) (MIT, with
icon sets under their own licenses); `ui/src/styles/nerd-symbols/LICENSE` has the details.
