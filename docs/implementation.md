# How Seti implements the protocol

TLDR: [The SETI Protocol](protocol.md) says what Seti does; this page says how this codebase does
it. One Node server owns every agent session and all state in PostgreSQL. The EA is a separate
Python process. Agents run in bubblewrap inside a systemd scope, behind a per-agent egress proxy.
Pollers, reminders, third-party mod logic and file converters each run in an engine or sandbox of
their own. Seti uses the reference values in the protocol's Appendix A.

## Processes

```
 browser --HTTP, SSE--> seti server (Node, 127.0.0.1:3006)
                          |-- routes, store (PostgreSQL), audit chain
                          |-- runner: one runtime process per open agent, each under bwrap
                          |   in a systemd scope, with an egress proxy reached by a unix socket
                          |-- poller and webhook filter worker threads (QuickJS in WebAssembly)
                          |-- schedulers: PR poller, reminders, backups, retention, EA inbox
                          |-- children: reminder runs, mod logic runner, file converters
                          '-- Redis: shared caches and event relay
 EA (Python, run/ea.sock) <--/api/ea proxy-- seti server
```

| Process               | What it is                                                                 | Protocol      |
| --------------------- | -------------------------------------------------------------------------- | ------------- |
| `seti.service`        | The Hono server in `server/`; holds the open sessions in `session-host.ts` | ENT-13        |
| `seti-node.service`   | `server/src/node/main.ts` with `SETI_NODE=split`; holds the open sessions  | NODE-1        |
| Agent sessions        | Claude Code via `runtimes/claude/` and the Agent SDK, about 300 MB each    | 3.2, 7.2, 7.8 |
| `seti-ea.service`     | The EA in `ea/`, a pipecat process with its own token                      | 14            |
| Poller workers        | Worker threads in the server (`SETI_POLLER_WORKERS`, 2 by default)         | CHN-12        |
| Filter workers        | Two worker threads in the server, a fresh QuickJS engine per delivery      | CHN-32        |
| Mount workers         | Two worker threads in the server that read the host for a sandbox's mounts | 7.2           |
| Reminder runs         | A fresh `node --permission` child per run, inside `bwrap --unshare-all`    | CHN-20        |
| Mod logic runner      | Long-lived children (`SETI_MOD_WORKERS`), a fresh QuickJS engine per event | MOD-12        |
| Converters            | poppler, LibreOffice, ffmpeg, ffprobe and resvg for share pages, sandboxed | PUB-7         |
| `cloudflared.service` | Optional tunnel                                                            | none          |
| `seti-redis@<user>`   | Optional Redis on a unix socket                                            | none          |

A stop (SIGTERM or SIGINT) runs `cutRunningTurns` in `server/src/restart-cut.ts`, which writes one
`restart_cut` row per running turn and interrupts it, within `stop_grace` and well inside
systemd's default stop timeout. Startup reads those rows in `server/src/restart-resume.ts`
(RES-1 to RES-8). A crash leaves no rows, so every agent still `running` is treated as a `user`
turn. `server/src/lost-work.ts` then finds the background work that stopped from the stored
`background.changed` and job reports, and tells the idle agents that had some (RES-10).

With `SETI_NODE=split` the sessions run in a separate node process instead, behind
`SETI_HOME/run/node.sock`. The server connects to it as a client (`node-client.ts`, wired in
`node-split.ts`), applies its journal from cursors kept in `node_cursor`, answers its asks and sends
it commands. A stop of the server cuts no turns; a stop of the node has the server record them
first. `server/src/node/imports.test.ts` lists each module of the node that still loads the store.

One process owning every session caps a host at a few dozen open agents. The path past that is
runner workers that claim agents from PostgreSQL (`FOR UPDATE SKIP LOCKED` with a lease), with the
PR poller and reminder ticker on one elected process; the storage split below already allows it.

## Code map

[CONTRIBUTING](../CONTRIBUTING.md#code-map) lists the top-level folders. This table maps each
protocol section to the files that implement it. Paths are under `server/src/` unless they start
with another top-level folder.

| Section        | Main files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 3 Entities     | `shared/src/tasks.ts`, `shared/src/inputs.ts`, `shared/src/requests.ts`, `shared/src/events.ts`, `shared/src/runtimes/`, `events/`, `db.ts`, `pending-requests.ts`, `codex-status.ts`, `runtime-watch.ts`, `codex-install.ts`, `codex-fetch.ts`, `codex-pin.ts`, `gemini-status.ts`, `gemini-fetch.ts`, `gemini-pin.ts`                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 3.7 Ledger     | `sources/` (one adapter per source, `refs.ts` for cited URLs, `quote.ts`, `match.ts`), `store/sources.ts`, `routes/sources.ts`, `shared/src/sources.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 3.8 Desk       | `desks.ts`, `desk-cards.ts`, `desk-context.ts`, `desk-submissions.ts`, `desk-submission-frame.ts`, `desk-answers.ts`, `desk-thread.ts`, `store/desks.ts`, `store/desk-cards.ts`, `store/desk-submissions.ts`, `routes/desks.ts`, `shared/src/desk.ts`, `shared/src/desk-cards.ts`, `shared/src/desk-submissions.ts`, `seti-tools/desk-tool.ts`, `seti-tools/desk-tools.ts`, `ui/src/panels/tasks/desk/`, `ui/src/panels/desks/`, `ea/src/seti_ea/desk.py`                                                                                                                                                                                                                                                                                        |
| 4 Turns        | `runner.ts`, `session-host.ts`, `session-ingest.ts`, `codex-spend.ts`, `gemini-spend.ts`, `codex-host.ts`, `acp-host.ts`, `relay-gate.ts`, `codex-decide.ts`, `rules-decide.ts`, `session-spec.ts`, `session-realise.ts`, `runtime-host.ts`, `runtimes/`, `agent-session.ts`, `rewind.ts`, `turn-asking.ts`, `closing-line.ts`, `task-location.ts`                                                                                                                                                                                                                                                                                                                                                                                               |
| 4 Restarts     | `session-restart.ts`, `input-queue.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 4 Limit waits  | `limit-signals.ts`, `limit-wait.ts`, `limit-waker.ts`, `store/limit-waits.ts`, `shared/src/limit-wait.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 4 Node link    | `node-link.ts`, `node-commands.ts`, `session-control.ts`, `session-mirror.ts`, `session-setup.ts`, `session-tools.ts`, `turn-asks.ts`, `shared/src/node-protocol.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 15.1 Node      | `node/`, `node-client.ts`, `node-split.ts`, `node-inbox.ts`, `node-outbox.ts`, `node-pid.ts`, `tool-calls-restore.ts`, `prompt-open.ts`, `store/node-*.ts`, `shared/src/node-frames.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 5 Updates      | `shared/src/channel-delivery.ts`, `inputs.ts`, `input-preface.ts`, `slack-link/` (UPD-14 to UPD-16)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 6 Attention    | `shared/src/attention.ts`, `task-blocked.ts`, `question-calls.ts`, `stall-watch.ts`, `ea-attention.ts`, `notifications.ts`, `question-pushes.ts`, `notify-scope.ts`, `presence.ts`, `attention-brief.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 7.1 Actors     | `access.ts`, `ea-guard.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 7.2, 7.3       | `sandbox.ts`, `sandbox-mounts.ts`, `sandbox-home.ts`, `sandbox-mount-rules.ts`, `sandbox-prepare.ts`, `agent-root.ts`, `sandbox-bwrap.ts`, `sandbox-codex.ts`, `sandbox-gemini.ts`, `sandbox-read-only.ts`, `egress-*.ts`, `sandbox-ca.ts`, `sandbox-aws-token.ts`, `task-proxy.ts`, `launch-plan.ts`, `proxy-grant.ts`, `provider-key.ts`, `egress-connections.ts`, `proxy-owner.ts`, `secret-asks.ts`, `ask-in-time.ts`, `ssh-agent.ts`, `ssh-masters.ts`, `ssh-master.ts`, `agent-access.ts`, `tool-relay.ts`                                                                                                                                                                                                                                 |
| 7.4, 7.5       | `permission-policy.ts`, `policy/`, `messaging/`, `permission-requests.ts`, `permission-timeout.ts`, `permission-guard.ts`, `repeat-hooks.ts`, `review-hooks.ts`, `shadow-hooks.ts`, `outward.ts`, `outward-push.ts` and `push-asks.ts` (PERM-15: `policy/outward.ts` reads the command, the Claude agent's `Bash` hook in `runtime-host.ts` and `codex-decide.ts` ask)                                                                                                                                                                                                                                                                                                                                                                           |
| 7.6 Changes    | `change-requests.ts`, `change-request-notes.ts`, `mcp-off-context.ts`, `shared/src/change-requests.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 7.7 Hostile    | `git.ts`, `git-jail.ts`, `runtimes/claude/probe-launch.ts`, `task-files.ts`, `html-preview.ts`, `uploads.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 7.8 Caps       | `launcher.ts`, `memory-scope.ts`, `scope-cpu.ts`, `scope-limits.ts`, `scope-control.ts`, `oom-guard.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 7.9 Reach      | `reach.ts` (reads), `reach-groups.ts` and `reach-items.ts` (one builder per group), `shared/src/reach.ts`, `shared/src/reach-words.ts` (the reasons and their sentences), `egress-route.ts` (the route that let a request through), `egress-reached.ts` (the node's counts), `store/egress-days.ts` (the day rows, EGR-22), `reach-text.ts` and `reach-prompt.ts` (the agent's prompt lines and its `agent_access`), `agent-moving.ts`, `reach-evidence*.ts` and `reach-moving.ts` (what would change in the sandbox, RCH-8), `socket-sampler.ts`, `socket-table.ts` and `store/socket-days.ts` (Host network's sockets, SBX-27), `ea/src/seti_ea/reach_text.py`, `ui/src/panels/access/ReachGroups.tsx`, `ReachLever.tsx` and `MovingGroup.tsx` |
| 7.10 Network   | `network-hosts.ts`, `net-access.ts`, `store/network-hosts.ts`, `routes/network-hosts.ts` (mounted under `/api/access`), `shared/src/network-hosts.ts` and `network-address.ts`, `ui/src/panels/settings/network/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 8 Secrets      | `secret-box.ts`, `connections.ts`, `scrub.ts`, `secret-questions.ts`, `secret-delivery.ts`, `output-scrub.ts`, `output-scrub-task.ts`, `task-secret-values.ts`, `value-matcher.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 9 Shared tools | `shared/src/shared-tools.ts`, `shared-tool-proposals.ts`, `shared-tool-files.ts`, `shared-tool-server.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 10 Events      | `shared/src/webhook-senders.ts`, `shared/src/webhook-sender-catalog.ts`, `channels/`, `pollers/`, `reminders/`, `quickjs/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 11 PRs         | `pr-inputs.ts`, `pr-self.ts`, `pr-link.ts`, `github-list.ts`, `pr-details.ts`, `shared/src/pr-fix-ci.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 12 Chat        | `team.ts`, `team-handover.ts`, `team-member.ts`, `team-mute.ts`, `team-active.ts`, `direct-privacy.ts`, `direct-codex.ts`, `user-receipts.ts`, `receipt-read.ts`, `team-receipts.ts`, `side-chat/`, `mods/side-chat/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 13 Tools       | `seti-tools/`, `questions.ts`, `question-tool.ts`, `question-asks.ts`, `question-guidance.ts`, `question-answers.ts`, `question-delivery.ts`, `question-frames.ts`, `question-lifecycle.ts`, `question-reminders.ts`, `question-subagent.ts`, `house-rules.ts`, `knowledge.ts`, `knowledge-review.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 14 Assistant   | `ea/src/seti_ea/` (`gate.py`, `asks.py`, `inbox.py`, `settle.py`, `held.py`, `promises.py`), `ea-deliver.ts`, `routes/ea-replies.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 15 Resilience  | `restart-cut.ts`, `restart-resume.ts`, `restart-waits.ts`, `lost-work.ts`, `permission-grants.ts`, `client-sends.ts`, `model-fallback.ts`, `archive-files.ts`, `owned-dirs.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 15 Storage     | `storage-overview.ts`, `storage-clean.ts`, `storage-orphans.ts`, `storage-schedule.ts`, `rebuildable.ts`, `dir-size.ts`, `size-cache.ts`, `sweeps/` (night, clone-sweep, clone-act, clone-judge, clone-places, clone-prs, root-sweep, root-moves, rebuildable, uses)                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 15 Disk floor  | `disk-floor.ts`, `disk-floor-start.ts`, `memory-floor.ts`, `disk-hold.ts`, `disk-release.ts`, `disk-room.ts`, `disk-mounts.ts`, `db-reserve.ts`, `owned-files.ts`, `store/disk-waits.ts`, `shared/src/disk-wait.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 15.2 Dreams    | `dreams/` (planner, ticker, settings, brief, now, trash), `routes/dreams.ts`, `store/dreams.ts`, `store/dream-nights.ts`, `store/dream-proposals.ts`, `runtimes/claude/dream.ts`, `revert.ts`, `mods/dreaming/`, `mods/dreams.ts`; the friction ledger (DRM-23 to DRM-28) in `friction/` (records, detect, build, ledger, rules, thresholds), `store/friction.ts` and `seti-tools/friction.ts`                                                                                                                                                                                                                                                                                                                                                   |
| 16 Audit       | `audit.ts`, `store/audit.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 17 Mods        | `mods/`, `shared/src/mods.ts`, `packages/mod-api/`, `upgrade/` and `routes/seti-upgrade.ts` (MOD-50); [Mods](mods.md) is the authoring guide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 18 Public      | `access.ts`, `routes/share-public.ts`, `share-preview/`, `converter.ts`, `rate-limit.ts`, `security-headers.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 19 Client      | `http.ts`, `etag.ts`, `devices.ts`, `shared/src/lenient.ts`, `ui/src/lib/poll-loop.ts`, `ui/src/lib/stale-build.ts`, `ui/src/lib/app-update.ts`, `server/src/ui-shell.ts`, `ui/build/dist-swap.ts`, `ui/src/lib/uploader.ts`, `ui/src/shell/calm/` and `ui/src/components/theme/themes/classic.css` (API-24), `ui/src/panels/tasks/calm/`, `ui/src/components/Planet.tsx` and `ui/src/components/StatusGlyph.tsx` (API-25), `ui/src/panels/tasks/plan-progress.ts` (API-27), `ui/src/components/ChangingText.tsx` and `ui/src/lib/retype.ts` (API-43), `ui/src/components/status-bar/UsageRow.tsx` (API-45), `server/src/file-pins.ts` and `ui/src/panels/files/PinnedFiles.tsx` (API-47)                                                        |

## Storage

- PostgreSQL 16 is the only store, reached on its unix socket with peer authentication, so no
  database password exists. Migrations (`MIGRATIONS` in `server/src/store/schema.ts`) run at
  startup in one transaction under an advisory lock, and the audit chain appends under a row lock
  on its head, so several processes can share one database.
- A transcript row keeps the message as its runtime wrote it. Ingest also fills columns from the
  row's neutral events (`server/src/events/columns.ts`): `runtime`, `thread`, the leading `event`
  type, `agent` (it holds the agent's own output) and, on a turn's end, `turn_usd`, `turn_ms`,
  `turn_steps` and `turn_reply`. Queries filter on these columns, not on the runtime's JSON. A row
  without `runtime` is not filled yet; startup fills such rows in the background, newest first
  (`server/src/store/event-columns.ts`). Until then the filters in `server/src/store/event-filters.ts`
  read such a row by its JSON, so every view shows it as before. The browser asks for runtime rows
  as events (`wire=events`), which `transcript.ts` projects from the cut, redacted copy; a client
  that does not ask gets the stored form (RT-6).
- A runtime's message is stored with kind `sdk` and read by the runtime its `runtime` column names
  (`shared/src/runtimes/stored.ts`); a row the fill has not reached is Claude Code's, since rows
  of any other runtime are filled when stored. A Codex message keeps the notification as Codex
  sent it beside the agent's own thread id. Codex reports tokens per model call, so at a turn's
  end ingest adds up the turn's calls and estimates their cost from OpenAI's public prices
  (`server/src/codex-spend.ts`, `runtimes/prices.ts`), read from the provider registry's dated
  table (`shared/src/providers.ts`); the turn end marks the cost as estimated. Archives keep
  each row's runtime. Readers that filter on JSON text read such a row by its event columns instead (`callText`, `callOrResultText` in `event-filters.ts`), and
  search indexes it from its neutral events (`server/src/events/search-text.ts`) where the search
  trigger indexes Claude Code's rows from their JSON.
- The evidence ledger (`source_item`) keeps one row per item an agent read: kind, container,
  match key, permalink, time and the `spans` that locate the text in a tool result, as JSON
  pointers into the result with an optional character range, and for a file or commit the
  `branches` of `origin` that were at its commit when it was read. The row names its transcript row and
  call, and a foreign key on the row deletes it with the row. A restore reads the ledger again from
  the restored rows (`rebuildSources` in `server/src/sources/record.ts`).
- The tool usage roll-up (`tool_usage`, `tool_usage_hour`) is counted where a transcript row is
  stored (`insertMessage` in `server/src/store/message-insert.ts`, through `UsageTally` in
  `server/src/usage/tally.ts`), so subagents' rows and every runtime count the same way.
  `tool_usage_open` maps a running call to its row until its end reports an error or not.
  Permission asks and refusals are counted where the audit log records a decision
  (`server/src/usage/decisions.ts`). `server/src/usage/backfill.ts` counts what was stored before
  migration 158 in the background, an agent per transaction with a pause after each page of 500
  rows, and prunes past 365 days (USE-1 to USE-4).
- Account limits are assembled by `buildAccountLimits` in `server/src/account-limits.ts` from the
  sources in `account-limits-sources.ts`; `account-limits-read.ts` gates and backs off the reads
  that reach a provider and keeps each account's last reading in `account_reading` (LIM-1 to
  LIM-3).
- Redis holds only what can be rebuilt: GitHub PR lists and the GraphQL budget, capability and
  account probes, the EA's live context, what each agent's transcript folds into, and pub/sub for
  agent events and group chat across processes. It keeps nothing on disk and never holds a token.
  `SETI_REDIS_URL=off` costs cache misses, not errors.
- An agent's subagents, todo list and background shells are folded from its transcript
  (`server/src/task-fold.ts`). The fold is saved in Redis with only what the views show, from
  messages stored with their credentials already redacted; a subagent's prompt and report stay in
  the transcript. After a restart Seti reads only the messages stored since, unless the folding code
  changed, messages are missing or older ones are being redacted again. Then, and without Redis, it
  reads the whole transcript, three agents at a time.
- Service secrets are key files in `~/.seti/credentials`, which systemd hands each unit with
  `LoadCredential=`. Values set in the UI are sealed into PostgreSQL by `server/src/secret-box.ts`
  under the `secret-key` file (SEC-5). [Security](security.md#where-each-secret-lives) lists each.
- Archiving packs an agent's folder and workspace into
  `~/.seti/archive/<task id>/files-<stamp>.tar.zst`. `server/src/archive-survey.ts` first lists
  what is there and picks what stays out: the folders Storage judges rebuildable
  (`judgeCandidates` in `server/src/rebuildable.ts`), so `dist`, `build`, `target` and `coverage`
  only where git ignores them. It also keeps build output that only a folder above it makes
  ignored, one that holds a repository with unsaved work, and every folder in a repository's own
  data. Before an original goes, the bundle is read back in full and must hold every path the
  survey kept. Its transcript moves into a compressed `task_archive` row.
- A published shared tool is written to `shared-tools/<name>-<hash>` under Seti's home (`tool.json`
  and the script); startup rewrites missing folders from the `shared_tool` table and removes the
  rest. Each session gets one stdio MCP server, `shared`, which is `server/src/shared-tool-server.ts`.

- Every stored setting appears in the settings document (`GET /api/settings-doc`). Its sections
  are declared in `shared/src/settings-doc-*.ts` from the zod schemas the settings routes validate
  with, each key described; `server/src/settings-doc/` reads them through the functions the pages
  read. A new column in a settings table fails `settings-doc/columns.test.ts` until it has a path
  or a reason it is state, and a new settings page fails `settings/json/settings-json.test.ts`
  until it has a section. A section's `security` keys are left out of the EA's document. Its
  defaults are in `server/src/settings-doc/defaults.ts`, which the compiler holds complete.

[Setup](setup.md#where-data-lives) lists every path on disk.

## Folder sizes, Clean and orphans

- **Sizes.** `GET /api/storage` (`server/src/storage-overview.ts`) answers at once from what is
  measured so far, with `measuring` while background work is pending. An agent's folders
  (`server/src/storage-folders.ts`) are its scratch folder, worktrees, workspace and sandbox
  folder, which Seti made, and checkouts it was given, which it did not. `server/src/dir-size.ts`
  walks a folder without following symlinks, counts each hard-linked file once, stops at
  `SIZE_CAPS` and marks such a size `capped`; one walk also sizes every folder directly inside.
  `server/src/size-cache.ts` keeps sizes for 10 minutes or longer, saves them in `folder_sizes`
  so a restart does not walk again, and serves the old value while a new one is measured (RES-19).
  Every walk and every look into folders (`server/src/folder-scans.ts`, and the nightly clean's
  use checks in `server/src/idle-walk.ts`) runs in the storage worker, a child process with
  its own heap cap at the lowest priority (`server/src/storage-worker.ts`,
  `server/src/storage-child.ts`, RES-27); plans and work checks wait their turn in
  `server/src/background-memo.ts`. ESLint refuses a synchronous folder listing on the server
  outside the files `eslint/sync-fs-fence.js` names, and any synchronous disk call in
  `server/src/dreams/`.
- **Tree.** `GET /api/tasks/:id/files/tree` (`server/src/task-files-tree.ts`) lists one folder
  through the same checks as `files/list`, with each folder's cached size, a rebuildable mark and
  a git badge from `git status --porcelain=v2 --branch` (`server/src/git-state.ts`, cached for 30
  seconds, 3-second limit) through `agentGit`. A sandboxed agent's private home and `/tmp` are
  read-only roots; the home's logins and Claude data (`sandboxHomeHidden`) are hidden (HST-9).
- **Diff.** `GET /api/tasks/:id/changes` and `GET /api/tasks/:id/changes/file`
  (`server/src/changes/`) find the agent's repositories among its code roots and the folders right
  inside them, and run `for-each-ref`, `merge-base`, `diff` and `ls-files` through `agentGitSeen`,
  so git runs in the jail as the agent's git sees the folder (HST-15). New files are read through
  `locate` and `openChecked` like Files. The Diff tab (`ui/src/panels/diff/`) polls the list every
  10 seconds while it shows and reads one file's diff when it is picked.
- **Turn edits.** `turnEdits` (`shared/src/turn-edits.ts`) sums each turn's finished edit calls
  per file from the rows already loaded: Claude Code's `structuredPatch` and create flag where its
  result carries them, else a runtime's patch or the call's before and after text. The browser
  copy of a Claude Code result drops the structured output except an edit's kind, file and the
  `+` or `-` mark of each changed line (`server/src/runtimes/claude/wire.ts`). The chat shows the
  summary as `TurnEditsLine` in place of the turn's result line, with the facts that
  `turnEndParts` (`ui/src/lib/turn-end.ts`) builds for both lines, and `server/src/digest.ts` adds it
  after the turn's end, so nothing is stored and no git runs per turn (API-28).
- **Clean.** `server/src/rebuildable.ts` finds candidates up to six levels down without entering a
  `.git` folder, a symlink or a candidate, then asks each candidate's repository with one
  `git ls-files` and one `git check-ignore` per batch. `server/src/storage-clean.ts` refuses with
  409 while the agent runs, re-plans on confirm, removes only what both the plan and the request
  name, and records one `task.storage_cleaned` event (RES-16).
- **Removal.** Every removal goes through `server/src/owned-dirs.ts`: `fs.rm` on the checked path,
  then for a linked worktree its main checkout's record is dropped with a jailed
  `git worktree remove` of the missing folder. `doomOwnedDirs` checks folders again against one
  read of the processes (`server/src/busy-dirs.ts`) and renames them into their root's hidden
  `.doomed` folder; `deleteDoomed` deletes one with `rm -rf` in a child process at nice 10
  (`server/src/delete-tree.ts`) and moves it back when that fails, and `deleteLeftDoomed`
  finishes at start what a stop left there.
  `removeNestedDir` removes one rebuildable folder inside an agent folder that passes the same
  checks, and only when its real path is the agent folder's real path joined with the target's
  relative path, so no symlink on the way leads elsewhere.
- **Orphans.** `server/src/storage-orphans.ts` lists folders in the scratch, worktree, workspace,
  sandbox and archive roots that no agent owns, is named for or works in, plus `task_worktree`
  records of agents not archived whose folder is gone. `server/src/orphan-verdicts.ts` runs the
  git check for uncommitted or unpushed work in the background, stamping each repository first;
  `server/src/orphan-removal.ts` runs one removal on the server for the whole choice, reusing a
  young clean verdict whose stamp still matches, and records `system.orphans_removed` for every
  25 removed (RES-17, RES-29).
- **Docker.** `server/src/docker-engine.ts` talks to the Docker Engine API on its unix socket
  (`SETI_DOCKER_SOCKET`) with no shell and works out `docker system df`'s numbers; the storage
  worker runs the read (`docker` job) and `server/src/docker-usage.ts` keeps the last reading for
  10 minutes, places it on its disk row and names Docker in disk lines. Its prune calls only the
  image and build-cache prunes, refuses delegates and records `system.docker_pruned` (RES-28).
- **Automatic clean.** `server/src/storage-schedule.ts` keeps its settings in `storage_settings`;
  an hourly sweep cleans agents idle past the chosen days and archived agents, skips running ones
  and stores the time and bytes of its last run (RES-18). Each tick also starts the nightly clean
  (`server/src/sweeps/night.ts`) once the idle clean ended; it runs once a night in its window
  while `storage_settings.nightly` is on, leaves out the agents and workspaces in
  `storage_clean_off` and records each night's deadline in `storage_sweep_night`; Dreaming has no
  part in it. What it frees and keeps lands in `clone_sweep_result`, which Storage sums per agent
  for the week and reads for last night's kept clones (RES-30). `refuseDelegates` guards orphan
  removal, the schedule and the nightly switches per agent and workspace; the EA reads the page and trees through `resource_usage` and cleans one agent
  through `run_archive_sweep`'s `clean_agent`, and `cleanAgent` refuses agents.
- **Backups.** `server/src/backup-schedule.ts` records each run in `backup_run` through
  `server/src/store/backup.ts`, and `server/src/backup-health.ts` turns the newest run, the newest
  good run and a device-id comparison with the disk mounts into the backup line `/api/system` and
  `/api/storage/backup` serve (RES-39, RES-40), with `alarm` for the sidebar (RES-46).
  `server/src/backup-folder.ts` checks and stores the
  folder in `backup_settings` (RES-41); the EA reads the line through `resource_usage` and changes
  the folder through `set_auto_archive`'s `backup_folder`.
- **Doctor.** `server/src/doctor-run.ts` lists the host checks in `seti doctor`'s order, which
  `doctor-cli.ts` prints and `doctor-report.ts` runs inside the server at most every ten minutes.
  `setup-checks.ts` adds the checks only the server can make, and `doctor-map.ts` gives each check
  its id and picks what Home lists, with the page that fixes it (RES-44). The UI reads it through
  `ui/src/hooks/useDoctor.ts` and draws it as `FirstDayCard.tsx` before the first agent and
  `SetupCaution.tsx` after, both in `ui/src/panels/home/`; the list's dismissal lives in this
  browser (`ui/src/lib/first-day.ts`).
- **Database shape.** `server/src/db-shape-cli.ts` runs `takeShape` in `server/src/db-shape.ts`,
  which reads the catalog (`db-catalog.ts`) and describes each column with `db-shape-columns.ts`
  and `db-shape-json.ts` in one read-only transaction. `db-shape-words.ts` collects Seti's words
  from the installed source and the migrations' SQL, and the file's schema is `dbShapeSchema` in
  `shared/src/db-shape.ts` (RES-45).
- **Migrations on shapes.** `server/src/db-shape-fill.ts` fills an empty database at a shape's
  migration with synthetic rows from a seed: parents before children, each column's value from
  SQL in `db-shape-fill-values.ts`, rows a CHECK, a reference or a unique key refuses left out, a
  table over 200,000 rows filled at a fraction, then the audit chain sealed and sequences moved
  on (`db-shape-seal.ts`). `server/src/migrations-on-shapes.ts` applies each later migration
  through `migrate` and times it; `migrations-on-shapes.test.ts`, which only the CI job of that
  name runs, does so for every shape in `server/test/db-shapes/` and checks the 60-second
  budget at full size, the audit chain and the store readers.

## Sandbox mechanism

Each agent's runtime process, each `!` command, its terminal and the rewind helper run under
bubblewrap with their own PID, network, IPC and UTS namespaces. `server/src/sandbox-mounts.ts`
builds the mount list of SBX-2: a private home under `~/.seti/sandbox`, the agent's folder under
`SETI_SCRATCH_ROOT` and its workspace read-write; the system, toolchains, Claude
Code configuration and approved shared tool folders read-only. The directory the server runs from
is never mounted, except the shared tool server's own file, read-only. Ubuntu 23.10 and later need
the AppArmor profile for `bwrap` that the installer adds ([Setup](setup.md#sandbox)).
A new agent's folders come from its root instead (ENT-26, SBX-22): `agent-paths.ts` resolves every
folder of an agent from its id and `root`, `agent-root.ts` makes the root and checks its `rw/`
entries (SBX-23), `sandbox-home.ts` lays the home, `/tmp` and ssh mounts for either layout, and
`sandbox-mount-rules.ts` holds `mountProblem`. Code that has only an agent's id and no database,
such as the egress proxy's socket and the ssh agent, finds the root on disk (`agentPathsOnDisk`).
An agent of the older layout moves into a root once (ENT-27, RES-49): `root-move-plan.ts` works
out every step without changing anything, which Storage also shows, `root-move.ts` checks the
agent and its folders in its lane and runs the steps through `root-move-steps.ts`, which takes
each back when a later one fails, `root-move-git.ts` points checkouts at their new paths,
`store/root-moves.ts` records the move in one transaction, and `sweeps/root-moves.ts` stages the
nightly moves by the first moved agent's resumed turn (`root-move-turn.ts`). The operator's path
(ENT-28) is `routes/root-moves.ts` over `root-move-operator.ts`, with the manifest in
`root-move-manifest.ts`, the undo in `root-move-undo.ts` and the check in `root-move-verify.ts`;
`seti roots` runs `root-move-cli.ts`, which calls those routes with the local user token. A moved
agent's sandbox links its old paths through `sandbox-moved.ts` (ENT-29); `root-move-guard.ts` is
the one guard every entry point asks (ENT-30), `root-move-recover.ts` takes back a cut-off move
or undo at start-up, `root-move-projects.ts` finds every Claude Code project folder of the work
folder, and `root-move-verify-sandbox.ts` runs the check's tests in the agent's sandbox, or on the
host for an agent outside it. `root-move-work.ts` finds what moves into `rw/work`, the folder Seti
made or a worktree it made, `root-move-worktree.ts` repairs a moved worktree in the jail and checks
git finds it at its new place, and `root-move-report.ts` lists for the dry run the extra folders
kept, the home folders a home-access agent loses and the folders its recent sessions worked in.
`root-move-kind.ts` names each move's kind, which the nightly clean and `move-all` gate on;
`root-move-pinned.ts` reads and writes git pointer files only as plain files at their own paths
and checks renames back for links; `root-move-carry.ts` carries what an agent wrote into the state
folders a move made back to its old sandbox folder at an undo. For an agent with Docker on,
`root-move-docker-records.ts` reads its engine's container and volume records from its storage on
disk, `root-move-docker.ts` works out what the move does to each path they bind and stops an idle
engine, and `root-move-docker-verify.ts` checks the moved storage and starts the engine on it.
Reading the host for that list (home folders, every repository's worktrees, the covers it makes)
runs once per sandbox in a worker thread (`sandbox-view.ts`); the server then assembles the mounts
from that view without touching the disk.

- **Network.** The namespace has only loopback. `socat` bridges `127.0.0.1:3128` to the agent's
  egress proxy in the server, over a unix socket. The proxy terminates TLS for Anthropic, GitHub,
  signed-in tool-server hosts and the agent's connection hosts with CAs in `~/.seti/sandbox-ca`,
  name-constrained to those hosts (EGR-4). SSH goes through a per-agent `ssh-agent` that holds
  only the keys of the agent's usable logins. A password host instead gets an ssh master per
  agent (`ssh-masters.ts` supervises, `ssh-master.ts` probes and starts it in its own bwrap
  sandbox, EGR-23 to EGR-26; `ssh-master-wake.ts` serves the socket the agent's ssh asks on and
  `ssh-master-budget.ts` holds the login limit), whose control socket the agent's ssh config names; the password
  reaches that sandbox on a file descriptor and never the agent's. `ssh-master-signals.ts` reads
  ssh's stderr into Seti's own reasons, counting only the target's lines, and the masters use a
  second ssh-agent per agent (`ssh-jumps/`) for key jump hosts. `ssh-refusals.ts` records a
  refused login on the host for every node and agent.
- **Host network.** For an agent with Host network on (SBX-25), `launchPlan` gives the sandbox
  plan `network: 'host'`, a grant with `loopback: true`, no container engine and no ssh;
  `taskSandbox` then leaves out `--unshare-net` and the socat bridge, reads the proxy's loopback
  listener (`task-loopback.ts`) for the proxy variables, and starts bwrap with the seccomp filter
  of `sandbox-seccomp.ts`, which refuses io_uring; a fixed `/bin/sh` line opens the filter file on
  fd 3 for `--seccomp 3`, so pseudo-terminals get it too. Inside, the command starts through the
  fixed Python step of `sandbox-landlock.ts`, which applies a Landlock domain that handles TCP bind
  with no port allowed (and abstract unix scoping from ABI 6) and then execs the command; the same
  file reads the kernel's Landlock ABI once, for the switch, the server's refusal and the doctor.
  `sandbox-resolver.ts`
  binds the resolver file under `/run`. The switch and its reason live in `host-network.ts` and
  `store/task-network.ts`, with the cloud metadata probe in `tcp-answers.ts`; the permission rules
  read it through `appliesTo`'s `closed` and `outside` scopes and the guard through
  `GuardScope.hostNetwork`. `doctor-host-network.ts` holds its doctor lines.
- **Memory.** A sandboxed Claude Code agent keeps its auto memory in its own project folder,
  `~/.claude/projects/<slug of its folder>/memory`, through the `autoMemoryDirectory` setting Seti
  passes with `--settings` (`ownMemory` in `runtimes/claude/realise.ts`), so its sessions load the
  folder its dreams edit even in a worktree. The memory folders of the checkouts behind its
  folders are mounted read-only, and `agent-memory.ts` names their indexes in its prompt (SBX-15).
- **Codex agents.** A sandbox planned for the Codex runtime (`launchPlan(task, 'codex')`) holds
  no Claude Code configuration: no `.claude.json`, no `~/.claude` mounts, no plugins, borrowed
  servers or claude.ai connectors. Its provider (`providerOf` in `shared/src/providers.ts`) is
  OpenAI, whose key is a connection, so its grant has `anthropic: false` and the proxy mints no
  Anthropic credential for it; its key is the connection `providerKeyConnection` names, whose
  placeholder the sandbox also sets as `SETI_MODEL_KEY`. `CODEX_HOME` is `~/.codex` in the
  private home. Everything Codex or its shell reads that the agent could write to change how
  commands run or are asked about is empty and read-only (`sandbox-codex.ts`): in `~/.codex` the
  settings, `.env`, sign-in (`auth.json`), execution environments (`environments.toml`),
  instructions (`AGENTS.md`, `AGENTS.override.md`), command rules (`rules/`, which run commands
  without asking) and agent roles (`agents/`); in the home, `~/.agents` skills and the startup
  files of zsh, bash and sh; and the machine's `/etc/codex` where it exists. Every other setting
  goes on the command line, which wins over any config file (`runtimes/codex/realise.ts`): no
  hooks, plugins, apps, goals, memories, skills, shell snapshot or reviewer model, and the
  sandbox's `PATH` for commands, which drops the helper folder Codex makes in its writable home.
  The session store (`sessions/`, the SQLite files) stays writable so a session can resume; the
  approval policy Seti sends with every resume and turn overrides what it holds. `AGENTS.md` in
  the agent's folders reaches its model as `CLAUDE.md` does for a Claude agent. Seti's own tools
  reach Codex through a relay (`tool-relay.ts`): the node serves each of the agent's tool servers
  on a unix socket in the agent's run folder, which only its sandbox mounts, and Codex starts
  `socat` to join that socket to its stdio. The socket is the agent's identity, so no token enters
  the sandbox, and every call runs on the control plane with the checks a Claude agent's calls get.
  The shared tools are the same stdio program as for Claude Code, with the agent's connection
  variables passed to it by name.
- **Permissions.** Claude Code runs in its `auto` permission mode with Seti's rules, and its
  auto-mode classifier is the classifier of PERM-2. In auto mode Claude Code drops broad shell
  allow rules, so the classifier also reviews a sandboxed agent's shell commands. Where auto mode
  is unavailable Claude Code starts in `default` mode and every call no rule allows becomes a
  request. Bypass is Claude Code's `bypassPermissions` mode, which still applies ask rules and deny
  rules. The repeat guard and review rules are `PreToolUse` hooks, so they hold in Bypass. Audit rules
  reach Claude Code as ask rules, so it hands each call one names to Seti, where `audit-rule.ts`
  decides it with the evaluator and `audited-calls.ts` saves it before it runs (PERM-38); other
  runtimes' calls and the write hold save theirs through the same function. Seti's
  own evaluator (`policy/`) decides each call beside Claude Code in shadow and changes no outcome:
  its hook answers at once and decides on a later turn of the event loop. `shadow-hooks.ts` reports
  each comparison to the control plane as a `policy.compared` journal entry, which `policy_shadow`
  counts per day, kind, step and rule ref, with no input, command, path or rule text; it also
  counts decisions that failed or took over 50 ms (PERM-12). `pnpm seti:doctor` shows the last seven
  days, and `GET /permissions/shadow` and `seti_overview` with `permissions` read the counts.
  The same entry counts a hit on the stored rule it names when Claude Code did what the rule said
  (`rule-hits.ts`, PERM-34); `codex-decide.ts`, `egress-rules-check.ts` and `egress-write-check.ts`
  count the rules that decide there. `narrow-rule.ts` gives each request's call its narrowest rule
  and offers it after three unedited allows (PERM-35).
- **Runtimes without a classifier.** An adapter declares in `capabilities.gate.classifier` whether
  its runtime has a classifier to defer to. Without one the evaluator asks where it would defer,
  keeps the sandbox's built-in shell allow in auto mode only for a line it fully reads, and lets a
  line run that its own read-only list (`policy/read-only.ts`) passes: listed commands run
  directly, reading inside the working directories, with no redirect, substitution, variable or
  wrapper. Claude Code has a classifier, so this changes nothing while it is the only runtime.
- **Codex agents' calls.** Codex asks before every command, edit and tool server call, and the
  node hands each ask to the control plane as its neutral call (`call.decide`, `codex-decide.ts`).
  The evaluator reads it under Claude Code's tool names, so the user's rules apply as written: a
  command is `Bash`, an edit `Edit` or `Write`. A guard or deny rule refuses it at once and is
  audited; a review or ask rule asks as for any agent; any other call becomes a request with Allow
  and Deny only and no editable fields, and the answer route refuses Always allow for it. Beside
  each answer the user gives, the evaluator's own verdict is counted in `policy_shadow` with mode
  `codex` and the answer as `user-allow` or `user-deny`; the Claude Code summary leaves those rows
  out. With `evaluator_decides` on in the Codex settings (`codex_settings`, on by default; the
  migration that made it so changed only the column default, never a stored choice), an allow
  from a rule or the read-only list answers without the user. `decideCodexCall` keeps each call
  that waits for the user by request id; turning that setting on runs
  `redecideWaitingCodexCalls`, which settles a waiting request the rules now allow or refuse through
  `answerByRules` (`permission-requests.ts`). The settle is the same conditional update a user's
  answer makes, so the first one wins and the other is refused (PERM-14). Seti turns Codex's own
  question tool off; a call of it that still arrives goes to the user as any question does. The node's Codex host (`codex-host.ts`) serves the agent's tool
  servers through the relay. Codex runs with `model_reasoning_summary="auto"`, since the models
  Seti offers send no reasoning summary unless asked; its reasoning items carry the summary, which
  the projector serves as a `reasoning` event, and never the sealed `encrypted_content`, which stays
  in Codex's session files in the sandbox's private home (RT-14). Codex is asked not to stream item
  parts or the turn's running diff,
  so a Codex agent's rows are its whole items; a line Codex wrote that Seti cannot read is shown
  live and not stored.
- **Symlinks.** `decide` reads no disk. Before it runs, the shadow lists the paths a call names
  (`policy/named-paths.ts`) and resolves them where the session runs (`resolve-paths.ts`); links
  above a working directory or home do not count. A deny or ask rule matches a path as given or
  where it leads; an allow rule and the working directories need both, and a path that leads
  nowhere known, such as a link loop, is never allowed by a rule.
- **Memory and CPU.** Each agent's process tree starts through `systemd-run --user --scope` with
  `MemoryMax`, 1 GB of `MemorySwapMax`, `OOMPolicy=continue`, `CPUWeight=50`, `CPUQuota` and
  `BindsTo=` the server's unit, so agents end with Seti (CAP-5). Every 100 ms Seti raises the
  `oom_score_adj` of tools in the scope to 800, so the kernel stops the largest tool before Claude
  Code (CAP-2). `memory.events` and, where readable, `journalctl -k` name what was stopped.
  `MemoryHigh` is `infinity` unless set as an advanced setting. The agent learns its cap through
  its prompt and `SETI_MEMORY_CAP_MB`, and Node tools default to a heap of 70% of it. The CPU
  quota needs the cpu controller delegated to the user manager; without it scopes carry the memory
  cap alone, and without a user manager (or with `SETI_MEMORY_SCOPES=off`) agents run unscoped.
- **Script engines.** Pollers run in QuickJS compiled to WebAssembly, a fresh engine per run on a
  worker thread; memory is capped by the WebAssembly maximum, a worker has a 128 MB heap and is
  terminated 2 seconds past its run's timeout, and the worker replaces every secret value in what
  it returns. Webhook filters use the same engine and worker pool code
  (`server/src/quickjs/pool.ts`) on workers of their own with no host functions but `log`, warmed
  at startup when any filter is on, so a delivery starts no process. Reminders run in a child Node with `--permission`, an empty environment and a module
  hook that admits only pure builtins, inside `bwrap --unshare-all`; `server/src/script-sandbox.ts`
  builds that command for reminders and mod logic alike.
- **Converters.** `server/src/converter.ts` runs each converter in bwrap with every namespace
  unshared and no capabilities, `/usr` and font configuration read-only, a read-only copy of the
  input, prlimit caps (512 MB to 1.5 GB of memory, CPU time, file size, open files), a wall-clock
  timeout on the process group, capped output, and at most two at once at low priority.
  LibreOffice starts from a fresh profile with macros disabled and Java off.
- **Agent-writable folders.** Seti runs git there only through `agentGit` in `server/src/git.ts`,
  which starts it in the jail of `server/src/git-jail.ts`: bwrap with its own user, process and
  network namespaces, `/usr`, `/etc` and the repository's top (read-only) and git folders
  mounted, nothing else of the home or Seti's data, and an environment of git variables only
  (HST-2). An older agent's worktrees are listed, removed and restored the same way, in the main
  checkout `mainCheckout` reads from the worktree's own git files (`server/src/archive-worktrees.ts`,
  TURN-27). `gitMounts` in
  `server/src/sandbox-mounts.ts` makes the read-only covers of SBX-16, empty where missing. Seti
  probes capabilities through `server/src/runtimes/claude/probe-launch.ts` (HST-4), and serves
  HTML previews under the policy in `server/src/html-preview.ts` (HST-5).

## Writing a runtime adapter

A runtime adapter is the only code that starts and talks to one agent runtime, such as Claude
Code. The conformance suite is its contract: an adapter is done when it passes every case that
applies to it, or the case is a recorded gap with its reason.

### The interface

`server/src/runtimes/adapter.ts` defines a `RuntimeAdapter`: an `id`, its `capabilities`, and two
steps.

- `realise(spec, launcher, host, abortController)` turns Seti's `SessionSpec` into what the
  runtime starts from. The launcher decides where the process runs and with which environment.
  The host answers the runtime's permission asks and serves Seti's own tool servers. Aborting the
  controller ends the session.
- `open(realised, input, rewind)` starts or resumes the session, at a rewind point when one is
  given. Inputs arrive in order as `SessionInput`s, and the session begins work when its `events`
  are first read.

The `RuntimeSession` that `open` returns yields `SessionReport`s until the session ends: each
runtime message with its neutral events and what the session half reads from it, what became of
each input, and how a rewind went. It offers `interrupt` and `close`, and the optional controls
(`retract`, `stopBackground`, `toolServers`, `setPolicy`, `setMode`) only where the runtime can do
what they do. An absent control is a normal state.

Two rules hold for every adapter. It never starts a process itself: it calls `launcher.spawn`, and
it refuses a sandboxed launcher that has no spawn. It adds no credential to the process's
environment: inside the sandbox, the only keys are the placeholders the launcher sets for the
egress proxy.

### One-shot calls

Every runtime also answers one question with no tools, for a second opinion: its
`capabilities.oneShot` (`server/src/runtimes/one-shot.ts` holds the types; `claude/one-shot.ts`
and `codex/one-shot.ts` the runtimes' parts), read through `oneShotFor`. It opens a new
session that offers the model no tool, refuses any call it makes without asking anyone, and keeps
nothing to resume: Claude Code with no tools, settings or tool servers, one turn and no saved
session; Codex with no tool server, an ephemeral thread and every ask declined. `runOneShot`
reads its one turn and returns the answer, its tokens and its cost, reported or priced from the
tokens; it ends the session on a time limit, on the caller's signal, past an output token limit,
or when the model keeps calling tools.

A one-shot runs in a bare maintenance sandbox (`maintenanceLauncher` with `bare`): an empty
folder of its own, none of the agent's folders, memory or Claude Code state, and a proxy that
reaches only the model provider, with the agent's Claude login or the connection that carries its
OpenAI key. The request names the runtime's program where Seti installs it (`runtimeProgram`),
as a session's spec does. Cases OS-1 and OS-2 cover every adapter's one-shot, asking the model
the target's `oneShotModel` names.

### The conformance suite

`server/src/runtimes/conformance/` holds the suite. `describeAdapter(target)` registers a test per
case. The cases live in `cases-<area>.ts` by area: lifecycle, interrupts, queued input, reports,
events, tool calls, permission asks, questions, subagents and plans, launch, failures and
one-shots. Each
case names the protocol requirement or interface member it proves. A case waits at most two
seconds for anything and finishes in milliseconds when it passes, so "never hangs" means "settles
within the bound". A target whose rig runs a real program may set a longer bound with `boundMs`.

A case that does not apply to the runtime is skipped with the reason, read from the adapter's
`capabilities` or the target's profile. A case the adapter is known to fail is listed in the
target's `gaps` with the reason; it runs expecting the failure, so a fix makes the test fail until
the entry goes. A case is never weakened to make an adapter pass.

`suite.test.ts` runs chosen cases against deliberately broken adapters and expects each to fail,
so the suite cannot pass vacuously. `isolation.test.ts` checks that no production module imports
the suite or the scripted adapter, and that no adapter module imports `node:child_process`.

### The target

A target is the adapter as the suite drives it, in `runtimes/<id>/conformance-target.ts`:

| Member    | What it holds                                                                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `adapter` | The adapter itself.                                                                                                                                          |
| `profile` | What the runtime does that `capabilities` does not state yet: turn starts, threads, plans, steering, input reports, background work, the kinds Seti decides. |
| `gaps`    | Known failures by case id, each with its reason.                                                                                                             |
| `host`    | The host the adapter gets, built from the suite's neutral answers.                                                                                           |
| `rig`     | A fake runtime that plays a neutral script and records what it saw.                                                                                          |
| `oneShot` | The runtime's one-shot and a model it offers, where it has one.                                                                                              |

The rig is the part an adapter's author writes. It turns each step of a neutral script (say,
think, call, hold, subagent, compact, exit, and the rest in `script.ts`) into what the runtime
would send, through the adapter's own transport. It records the processes started through the
launcher and any started outside it, and the tool calls that ran, and it can kill the newest
process from outside.

A rig may also run the vendor's real program. The Codex rig starts the pinned `codex` binary named
by `SETI_CODEX_BIN` through `conformance/real-process.ts`, answers its model calls from a scripted
Responses API (`codex/conformance-responses.ts`), and puts a login shell profile in the program's
home that prints each scripted command's output instead of running it. Without the variable its
cases are skipped. `pnpm --silent --filter @seti/server run codex-binary <folder>` fetches the
pinned binary with the same code Seti installs it with (`codex-fetch.ts`), checks it against
`codex/pin.json` and prints its path; CI runs the cases with it.

The rig drives Codex outside Seti. `codex-proof.test.ts` and `codex-proof-split.test.ts` run the
same binary as an agent of Seti: started by the runner in the agent's sandbox, its model calls
through the agent's egress proxy, its calls answered through permission requests and questions,
and Seti's tools through the relay, in one process and with a split node. The proxies reach a
local HTTPS stand-in for `api.openai.com` through `routeEgressForTests` in `task-proxy.ts`, which
only test files call (`egress-seam.test.ts` holds that); the split node starts from the test-only
entry `test-codex-node.ts`. They run where `SETI_CODEX_BIN` is set and the sandbox works, and CI
fails without either.

### The scripted adapter

`server/src/runtimes/scripted/` is a second, test-only adapter that passes every case. It drives
a stand-in runtime over standard input and output, one JSON object per line, with permission
requests and input reports on the same pipes and saved sessions kept on a fake machine. It is
shaped like a runtime that speaks a wire protocol of its own, so it is the model for an adapter
that does not go through a vendor library. No registry names it, so no install can select it.

### Adding an adapter

1. Create `server/src/runtimes/<id>/` with the adapter, its projector (the adapter's `project`,
   which the suite also runs on each stored message) and its transport, and keep the vendor's
   package inside that folder.
2. Write `conformance-rig.ts`, `conformance-target.ts` and a `conformance.test.ts` that calls
   `describeAdapter`. Declare in `capabilities` and the profile only what the runtime does.
3. Run `pnpm --filter @seti/server exec vitest run src/runtimes/<id>/` until every case that
   applies passes or is a recorded gap.
4. Add the adapter to `server/src/runtimes/registry.ts`.

## Messaging adapters

A messaging adapter is how Seti knows one messaging service's MCP tools: which calls send, which
read and which fetch a thread, what a send says, how the chats and people it names read, and where
a send that ended well put its message. `shared/src/messaging.ts` defines the `MessagingAdapter`
interface, and `server/src/messaging/registry.ts` lists Seti's own adapters: WhatsApp, Slack's own
server, a Slack server the user marked as theirs, and Gmail; `messagingAdapter` also finds a
running mod's adapter (Mod adapters, below).

An adapter has two halves. Its profile is data, in `server/src/messaging/profiles.ts`: the
service, its label, the service whose threads its sends start (Slack for both Slack adapters),
the proof that a server is that service (`ServerProof`: a remote https host, where `.slack.com`
covers subdomains; a word of a host-run program's command line; or the user's mark) and its tools
as name patterns, each an exact name or one with `*`, in four kinds: `send`, `read`, `thread` and
`manage`, the last for changes to the user's own account such as a draft, a label or the trash.
The patterns come from each service's tool table in `policy/`. Its behaviour is code:
`sendFields` for the send card's recipient, thread, editable body and, where the service has
them, a mail's subject and copies or a schedule's time; `namesIn` and `display` for names, backed
by the names Seti learned (`store/slack-names.ts`, `store/whatsapp-names.ts`); `words` for the
request's plain words (PERM-20); `summary` for the request's one-line summary; and `sentIn` for
thread following (THR-9), such as Slack's message links and Web API answers
(`server/src/slack/sent.ts`) or the marked client's success line. `mcp-identity.ts` reads the
profiles' proofs, so a server is never recognised by its name.

`threads/follow.ts` follows each adapter's sends once the call's server proves to be that
adapter's service. `threads/slack-send.ts` also follows Slack sends no proof covers, by the
tool's name, such as a connector's `slack_send_message`, and `chat.postMessage` from the shell;
a message both report is followed once.

Thread sources, which read the replies a webhook delivers (`threads/sources.ts`), stay keyed by
thread service rather than by adapter: WhatsApp's bridge source serves both the WhatsApp adapter
and a server treated as WhatsApp, and Slack's serves three adapters, each reaching it through its
profile's `threadService`.

Every tool an adapter's `send` patterns name is a send, a scheduled send and an upload included
and a draft never, and a send is always held: its rules read
as `sends` (`rule-effects.ts`), a starter set reviews it, and Flow never allows it. No part of an
adapter can approve a call or mark a send as anything else.

### User marks

Treat as in MCP settings stores one mark per server of the user's own config in `mcp_mark`
(`store/mcp-host.ts`): the server's name, a pin of its entry (`mcp-mark-entries.ts`: the stdio
fingerprint Runs on the host uses, or a hash of a remote entry's transport, URL and header names),
the choice, the tools the user sorted and the send's field map (TOOL-18). `mcp-marks.ts` lists
the markable servers with Seti's suggestions (`messaging/suggest.ts`, fixed word matching over
each probed tool's name, description and annotations, and `roleOf` over the arguments Seti saw
declared), and sets and clears marks behind `refuseDelegates`. The Slack client choice is the
built-in `SLACK_CLIENT_ADAPTER`; any other choice becomes `markedAdapter` (`messaging/marked.ts`),
whose profile says `sortedBy: 'user'` and whose service is `marked-slack`, `marked-mail` or
`marked-whatsapp`.

`mcp-identity.ts` tries Seti's own proofs first, host then program, and reads a mark only when
neither applies, so a mark never changes a proved server; a running mod adapter's host comes last. `serviceAdapter` finds a built-in
adapter in the registry and builds a marked one from the current mark. `sortedOutsideSeti`
(`sortedBy` of `user` or `mod`) is the one switch for TOOL-19 and MOD-36: `profileCallKind` reads
an unsorted tool as a send, `rule-effects.ts` also counts a declared send, and `addsHoldsOnly`
gives Flow no marked or mod service and caps a starter set. `messaging/field-reading.ts` holds
what a mark and a mod adapter share: `sortedWords` never returns a `quick` request and sends a
send through `plainReadSend` with a `ReadMessage` built from a field map, only when every named
argument holds plain values and no other argument reads as a recipient, copy, message or HTML by
`roleOf`; `sentPlace` places a followed send. `request-plain-call.ts` gives a tool sorted as
no send the unknown-server reading when that reads a send, and `starter-rules.ts` caps a marked
server's allow list at the unmarked one's. `threads/follow.ts` follows a marked server's sends
only for servers with a mark row and only for a tool the user sorted as a send: Slack by
`slackApiAnswerPlace` when its channel and thread are the call's own, WhatsApp by
`whatsappChatPlace`. `mcp-folder-servers.ts` keeps the servers each session reported with their
scope (`watchSessionMcp`), and `shadowedFor` tells whether an agent's own folder runs a project or
local server of a name, else by the probe of its working folder; plain words, Flow, thread
following and WhatsApp name learning ask it per call, while settings rows mark a folder's own
server in `withRecognised`. `mcpMarks` writes Slack client marks to the old
`mcp_slack_client` table too, for a rollback.

### Mod adapters

A mod declares each adapter in `messagingAdapters` (`shared/src/mod-messaging.ts`), gated by the
`messaging.adapter` capability in `manifestProblem` and the consent diff in `mod-diff.ts`.
`server/src/mods/messaging.ts` registers it into `modMessagingAdapters`
(`messaging/mod-adapters.ts`), a `Registry` keyed by `mod:<mod>.<id>` whose disposer the mod host
keeps: a third-party mod's on start (`third-party-run.ts`), reading through an `onMessaging` event
in its logic pool (`logic/prelude.ts`, caller `messaging`); a bundled mod's from
`api.registerMessagingAdapter`, reading in its server half. `modAdapterRefusal` refuses a proof
other than `remote` or `marked`, a host outside the grant, one that overlaps a remote proof in
`profiles.ts`, the host of a counting mark (`markedServers` in `mcp-mark-entries.ts`) of another
choice, or another mod adapter's host; `registerModAdapter` writes the refusal to the mod's log
and goes on. `modServiceAt` proves a server by a running adapter's hosts in `mcp-identity.ts`, and
a mark naming a `mod:` service (table `mcp_mod_mark`) proves one by the user's choice.

`messaging/mod-adapter.ts` builds the `MessagingAdapter` with `sortedBy: 'mod'`. Its `words` ask
the mod only for a tool its `send` patterns name (`sortedWords` tells `named` whether the tool was
sorted as a send), through `readWithin` (5 seconds); a card waits at most `MOD_CARD_WAIT_MS` and
`late` in `mods/messaging.ts` words the pending requests again once the reading comes, matched by
the call's `canonical` JSON. It parses the answer
with `modSendReading`, and turn each returned value into the argument holding exactly it
(`fieldsFromReading`); that field map then goes through `sortedWords` as a mark's does, and any
failure becomes an `Unread` reason in Seti's words. A checked reading is kept for a minute per
call, so the card, the summary (`request-text.ts`) and thread following ask once.
`threads/follow.ts` follows a mod adapter's sends with `modSentIn` among the sorted sends of
marked servers, only when `readingOf` accepts the reading and `recipientArgument` reads its
recipient argument as one. A mark of a mod's service lives in `mcp_mod_mark`, which the previous
release does not read; `mcpMarks` reads both tables.

## The EA

The EA is a pipecat process: OpenAI models for chat and voice, Deepgram for speech to text and
ElevenLabs for text to speech. Its tools live in `ea/src/seti_ea/*_tools.py`, `tools.py` and
`actions.py`, and every write passes `gate.py`, which records the ask in Seti's `ea_ask` table
(EA-3, EA-4). Its `think` tool hands a hard question to a reasoning model (`EA_THINK_MODEL`) with
only the read tools in `THINK_TOOLS` and `store=False` at OpenAI; the conversation goes on while it
works. `promises.py` implements EA-12 without a model call. `settle.py` and `held.py` implement
EA-10. The EA posts usage records (numbers and model names, never text) to `ea_usage`, kept 30
days. The language setting reaches Deepgram, ElevenLabs and the prompt; the wake word model knows
English sounds only. `wake_phrase.py` finds the wake phrase in transcripts by sound key (EA-32). `tool_list.py` serves the EA's tools at `/tools`, with an area read from
each name and the gate from `CONFIRM_TOOLS` and `ON_WORD_TOOLS`; the EA settings page lists them
(EA-20). `prompt_view.py` serves the EA's prompt parts at `/prompt` from the code each channel
uses, with the live context the last turn was given (`Conversation.live_note`) (EA-21).

### How the EA speaks

The EA's manner lives in its base prompt (`ea/src/seti_ea/prompt.py`) and in the short lines Seti
speaks while its tools run (`ea/src/seti_ea/announce.py`). It gives the answer first and stops. On a
call it aims for fifteen words, two sentences at most unless the user asks for detail, never reads
a list aloud and never ends with an offer. In the chat an overview is one line per item. After it
messages or starts an agent it says whom and the gist in a few words, on a call and in the chat, and
never quotes or restates what it sent unless the user asks. When it passes the user's request to
an agent it keeps their meaning and about their length, adds only what the agent needs to find the
thing, such as the PR number or repo, and adds no step, limit or condition the user did not give.
Its tone is composed and precise, with dry wit now and then and none about an error, a refusal or
security.

The user's request is the EA's yes. It asks first only for tools that take `confirmed` (EA-3,
EA-4), a public group chat post, stopping several agents at once, and work it proposes itself. It
refuses a security change rather than asking. An ask is one sentence of effect and a short
question; in the chat it ends with exactly "Shall I go ahead?", which shows the Yes and No buttons.

### Call audio

A call is WebRTC through pipecat's SmallWebRTC transport, which runs on aiortc. aiortc has no
settings for speech on a lossy network, so two small modules replace what it creates, and their
tests fail when the pinned aiortc version or the code they replace changes. `aiortc_opus.py`
encodes the EA's voice as 48 kbps mono Opus with in-band FEC and a 10% loss hint, so the browser
rebuilds a single lost packet instead of concealing it. `aiortc_jitter.py` buffers the user's audio
three packets deep and skips a packet the network lost, where aiortc's own buffer also drops
packets that arrived after it.

`link.py` watches the caller's microphone audio: while it is missing, the EA's speech waits up to
8 s and goes on where it stopped, and the gate forgets the user's last words (EA-18). The browser
reads `getStats` every two seconds (`call-quality.ts`) and reports the call's loss, filled-in
speech, jitter, round trip, path type and reconnects with its call end, as numbers only; the EA
logs one line per call with the user's audio loss, drops and the seconds of speech it held.

### Inbox relays

`server/src/ea-relay.ts` implements EA-19 behind `POST /api/ea/relays`, which only the EA's bot
token reaches. It checks the switch (`ea_settings.inbox_relays`, changed only through
`PUT /api/ea/settings/inbox-relays` by the user), then the recipient against `relayTargets`, then
the text, then the hourly limits, and claims the item in `ea_relay` before it posts the framed
direct message through `postTeamMessage`. A channel alert records its `channel_id` on `ea_inbox`
so the subscribed agents come from Seti's tables, not the payload. History pages attach each
inbox entry's relays, and `POST /api/ea/relays/:id/take-back` dismisses the relay's update while
it still waits for the agent. In the EA, `ea/src/seti_ea/relays.py` reads the switch for each chat
report, gives the model the relay rules and the report's item ids, and `RelayGuard` opens
`post_team_chat` with `to` and `relay_of` once per report. A report never counts as the user's turn,
so nothing in an item or a relay can answer an open ask. Reports on a call do not relay.

### Pass tasks on

`ea_settings.pass_tasks_on` (EA-25) changes only through `PUT /api/ea/settings/pass-tasks-on` by the
user; `setEaSwitch` in `server/src/ea-settings.ts` refuses delegates and audits the change, as it
does for inbox relays. `GET /api/ea/context-packs/prompt` carries the switch, so `PackPrompt` in
`ea/src/seti_ea/packs.py` builds the base prompt with `PASS_ON_RULE` or `ASK_FIRST_RULE`, and a chat
report opens `ACT_TOOLS` while it is on.

### The EA's provider

`server/src/routes/ea-provider.ts` serves EA-27 under `/api/ea/provider`, refused to the EA by
`notEa` and to agents and mods by `refuseDelegates` in `server/src/ea-provider.ts`. The row is
`ea_provider` and the key the sealed secret `ea_provider_key`; `ea-provider-probe.ts` makes the
Test request. Every save, removal and EA ask takes one advisory lock and hands the EA its provider
through `eaAsk` (`server/src/ea-socket.ts`) on `EA_SOCKET`. A save is stored only when the EA took
it or is not running, and `aligned` sends the EA what Seti holds when a change fails after the EA
may have taken it.

EA-28 holds for every call: `server/src/routes/ea.ts` and `server/src/routes/device-call.ts` relay
through `eaRequest`, which runs `checkOwnSocket` (`server/src/node/socket.ts`) before it connects
and names no URL, so nothing reaches a TCP port. `eaSocketChecks` in `server/src/doctor-ea.ts`
reads the EA's health on the socket, and on the TCP port only to explain a socket that does not
answer. In the EA, `ea_socket.py` serves the socket for the life of the process: `PUT /provider`
and, through `CurrentApp`, every route of the app `run.py` runs, behind `SetiOnly`. `run.py`
runs that app's lifespan and the signals in uvicorn, restarting it in place, and hands it the TCP
health port behind `HealthOnly` only when `health_listener` can bind it.
`provider.py` parses a provider and checks its base URL against the host Seti sent,
`apply_provider` lays it over the host file's settings, and `Supervisor` checks it (`check_provider`
in `llm.py`) one offer at a time and stops the server, which `serve` starts again on the new
settings and which asks Seti again after each start. The inbox pump waits for that ask.

## Agent text in the interface

Text an agent, the EA, a mod or a service wrote goes through `ui/src/components/markdown-text/`
(API-47): `MarkdownLine` for a line or a clamp, with `marks` for search matches, `MarkdownBody`
for a short body, and `plainLine` for a tooltip, an aria label or a canvas. `ChangingText` draws
its line with `MarkdownLine`, so every quiet line gets it. The fields that hold such text, and
that a new surface must never print as a bare string, are a task's `closing_line`,
`status_line` and `blocked`, the reason and live lines built from them (`reasonLine`,
`liveLine`, `stepNow`), a todo's content, a subagent's `description` and progress, a question's
`header`, `prompt` and option labels, a conversation hit's `snippet`, an EA follow-up's title and
a watch's note, and a knowledge note's title, body and verify line. Commands, paths, the user's
own words and what a card shows for approval stay plain.

## Surface heights

The interface sits on three heights, and each kind of element takes one of them. The colours live
in `ui/src/components/theme/themes/elevation.css`, mixed from each theme's own surfaces, and the
utilities that apply them are in the `@theme` block of `ui/src/App.css`.

| Height | Utilities                                       | Used for                                                                                                                                     |
| ------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Raised | `bg-surface-raised shadow-raised`               | What sits above the plane and asks to be read or used: the open agent's row, sidebar cards, the live EA chip, the message box, request cards |
| Flat   | the plane's own `bg-background` or `bg-sidebar` | Rows, transcript text and event boxes; a row lifts on hover with `shadow-lift`                                                               |
| Sunken | `bg-surface-sunken inset-shadow-sunken`         | Wells that hold something: the idle EA chip, command boxes on cards; `inset-shadow-plane` sets the sidebar a step below the main view        |

A raised element drops its border, since `shadow-raised` draws its edge, and in dark mode it is a
step lighter than the card with a faint highlight on its top edge, because shadows alone barely
show there. Popovers, menus and dialogs keep their own heavier shadows above all three.

## Looks, themes and heights

Three layers draw the interface, each with one job. A theme owns colour: Seti's own Default
theme (`default.css` under `calm.css`) or a mod's token file. A look owns type, corners, depth
and message shapes over whatever theme shows, and the surface heights above mix their colours
from the theme. The one look besides Calm is Classic (API-24).

The look rides with the theme choice: `look` in `themeChoice` (`shared/src/user.ts`), kept in
`user_settings.theme` for every device. `saveTheme` in `server/src/mods/themes.ts` keeps the
stored look when a choice leaves it out, so picking a theme never turns the look off, and stores
`look` only while it is `classic`. The EA's and agents' `set_mod_enabled` take a `look` beside
`theme`. In the browser `applyTheme` sets `data-look="classic"` on `<html>` beside `data-theme`.

`ui/src/components/theme/themes/classic.css` holds the whole look, keyed on that attribute:

- Tokens: the type families, `--text-prose`, `--radius` set to zero, which every `rounded-*`
  utility derives from, `--container-reading` (the `max-w-reading` column) set to `none`, and
  flat heights: `--surface-raised` is the card, `--surface-sunken` the muted surface,
  `--edge-raised` the border colour and every shade transparent, so `shadow-raised` draws a
  hairline and nothing rounded or raised remains.
- Data attributes for what tokens cannot say: `data-own-bubble` (the user's message),
  `data-agent-row` (a row of the agent list) and `data-slot="agent-header"` with
  `data-status-mark` (the state badge). Its rules are unlayered, so they win over utilities.
- `calm.css` stays off under the look (`:not([data-look='classic'])`), so Default shows the
  first palette in `default.css`, and the Default swatch follows it.

Corners therefore come from tokens only: a component writes `rounded-chip`, `rounded-control`,
`rounded-field`, `rounded-panel`, `rounded-card` or a Tailwind step, never a pixel radius, and
`rounded-full` stays round in every look. Words that only the Classic look shows, such as the
drawer buttons' labels in `PanelButtons.tsx`, read `look` from `useTheme()`.

## Motion

Everything that moves takes one language (API-52, API-53): 200 ms (`UNFOLD_MS`) for a move that
shifts layout, 150 ms (`QUICK_MS`) for a small fade or a count, one ease (`CALM_EASE`, the
`ease-calm` utility), opacity and transform only besides a row's height, and nothing under
reduced motion. The tokens live in `ui/src/lib/motion.ts`, with the fold keyframes in
`ui/src/styles/motion.css`; a component never writes its own milliseconds or easing. Nothing
moves on a screen's first draw, and a re-render that keeps the same data never replays motion.

| Helper (`ui/src/components/motion/`)             | Use it for                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `Reveal`, `Details`, `useFoldGlide`, `glideFold` | A part that folds open and closed: a disclosure, Show more, a section that appears             |
| `LeavingList` (`grow`, `as`), `usePresence`      | A list whose rows leave by folding away; `grow` makes a new row unfold so the rest glide aside |
| `useFade`                                        | A floating part, such as the phone's notice line, that pops in and out over the content        |
| `useValuePop`                                    | A count or badge whose number changes: a quiet rise and fade on each new value                 |
| `useLingering`                                   | A sheet its owner unmounts when closed: keeps it for the slide away                            |

Class tokens cover the rest: `OVERLAY_MOTION` on every Radix overlay in `ui/src/components/ui`,
`SLIDE_MOTION` on sheets, `POP_IN` and `POP_OUT` for small floating parts, `ARRIVE_MOTION` for a
row that fades in, `CHEVRON_TURN` for a fold's chevron and `PRESS_MOTION`, the base of `Button`,
which animates colours, shadow and the press but never a size. A control that changes size by
state snaps; give it its own transition only where the change needs to be followed by eye.

## Reference values

Seti uses every value in [Appendix A](protocol.md#appendix-a-reference-constants) of the
protocol. An install can change these:

| Constant or rule             | Where                                       |
| ---------------------------- | ------------------------------------------- |
| `idle_close`                 | `SETI_SESSION_IDLE_MINUTES`                 |
| `mem_cap`, `cpu_cap`         | Settings, Resources, and per agent          |
| `audit_keep`                 | `SETI_AUDIT_RETENTION_DAYS`                 |
| `session_life`               | `SETI_AUTH_IDLE_DAYS`, `SETI_AUTH_MAX_DAYS` |
| Request timeout (PERM-7)     | Settings, Permissions                       |
| Tier surfaces (ATT-8)        | Settings, Notifications                     |
| Resume after restart (RES-4) | Settings, Lifecycle                         |
| Repeat guard (GRD-4)         | Settings, Lifecycle                         |
| Poller and mod worker counts | `SETI_POLLER_WORKERS`, `SETI_MOD_WORKERS`   |

Every other value is a constant in `shared/src/` or `server/src/`, next to the code that uses it.

## Beyond the protocol

Seti also has features the protocol leaves to implementations: interactive terminals
(`server/src/terminal.ts`), the Files view and share link previews (`server/src/share-preview/`),
Claude Code plugins and MCP server settings, Home's graph and shipping counts
(`server/src/home.ts`), the Schedule tab (`shared/src/schedule.ts`), What's new
(`mods/whats-new/`), backups (`server/src/backup.ts`) and the public demo ([Demo](demo.md)).
[Security](security.md) covers the facts about them an operator needs.
