# The SETI Protocol

Status: Draft. Describes the reference implementation, Seti, at its current version, and may change.
Category: Specification.

## Abstract

SETI is a protocol for one user to run many coding agents from one control room. It defines agent
and turn state, how outside events become agent input, what counts as needing the user, and the
trust boundary between user, assistant, agents and extensions. An implementation that follows it
is interchangeable for clients, agents and extensions.

## 1. Conventions

The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be read as in RFC 2119.

- Each requirement has a stable identifier (`AREA-n`). Identifiers are never reused; Appendix B
  lists the retired ones. A range such as `ENT-1 to ENT-4` skips retired identifiers.
- A number written in a requirement is normative. A named constant (`like_this`) is
  implementation-defined: the limit MUST exist, and Appendix A gives its reference value.
- Lines starting `Why:` are non-normative.
- Times are UTC, ISO 8601. Sizes: KB = 1024 bytes.
- Enumerations are closed. A reader MUST tolerate unknown values (API-7).

## 2. Terminology

| Term           | Meaning                                                                             |
| -------------- | ----------------------------------------------------------------------------------- |
| Control room   | The server that owns all state and every agent session.                             |
| User           | The single owner. The only principal that holds reserved powers (ACT-3).            |
| Agent          | A long-lived unit of work with one conversation, one folder, one session.           |
| Runtime        | The agent program the control room starts and steers.                               |
| Session        | One runtime process bound to an agent, resumable by session id.                     |
| Turn           | One run of the agent from a prompt to a result.                                     |
| Subagent       | A child worker started by an agent inside its session.                              |
| Update         | An input from outside the conversation, delivered to an agent.                      |
| Assistant (EA) | A delegate that acts for the user through the same API.                             |
| Mod            | An extension, bundled or third-party.                                               |
| Delegate       | The EA, an agent using platform tools, or a mod.                                    |
| Credential     | A named bundle of access an agent picks.                                            |
| Connection     | One service's access inside a credential: hosts, a value, a variable.               |
| Channel        | A source of events: webhook, poller or reminder.                                    |
| Subscription   | A link from a channel to an agent or the EA.                                        |
| Workspace      | A named group of agents. Every agent belongs to exactly one.                        |
| Role           | A context text linked to an agent that states its function to itself and its peers. |
| Needs you      | The set of agents that cannot go on without the user.                               |
| Reason line    | One line, at most 120 characters, saying why an agent needs the user.               |
| Outward action | A tool call that changes or sends something outside the agent's folders.            |

The runtime MUST offer: a resumable session id; a hook before each tool call that can allow, deny
or rewrite it; a callback for calls no rule decides; a message queue that can join a running turn
between two steps; an interrupt; a hook at subagent start.

## 3. Entities and state

### 3.1 Agent

- ENT-1: An agent MUST have: `id`, `title`, `cwd`, `sandbox`, `home_access`, `profile_id`,
  `seti_control`, `bypass_until`, `pr_urls`, `input_mode`, `session_id`, `status`, `model`,
  `cost_usd`, `last_error`, `archived_at`, `pinned`, `workspace_id`, `folder`,
  `notifications_muted`, `status_line`, `unseen`, `asking`, `closing_line`, `blocked`, `limit_wait`, `disk_wait`,
  `delegated_by`.
- ENT-2: Stored status. A turn start clears each; the turn end clears `running`.

| Stored status | Set when                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| `idle`        | creation; a turn ends without error                                                                  |
| `running`     | a message is accepted (queued included); background work reports back                                |
| `error`       | the result is an error; the session fails or cannot start                                            |
| `stopped`     | a stop ends the turn; the session is closed mid-turn                                                 |
| `interrupted` | startup finds the agent still `running`; a resume fails                                              |
| `waiting`     | a usage limit ends the turn, or the disk floor (RES-35) or the memory floor (RES-43) holds a new one |

- ENT-3: Display status MUST be the first match of: `blocked` if `blocked` is set; `running` if a
  subagent runs; `complete` if idle, a linked PR merged and every linked PR is merged or closed;
  `asking` if idle and `asking`; else the stored status.
- ENT-4: Every turn end MUST set `unseen`, `asking`, `closing_line` and, on error, `last_error`.
  `unseen` MUST read false while running and MUST clear only when the user views the agent while
  it is not running. `closing_line` is the first non-empty line of the result, else of the turn's
  last text, redacted, null while running. It keeps its inline Markdown without the line's
  heading, quote or list marks, and is cut to 120 shown characters with every mark it opened
  closed (ATT-41).
- ENT-7: An archived agent MUST refuse every write but delete, restore, a workspace move and the user
  marking it seen (409).
- ENT-8: `home_access` MUST be false for every new agent and MUST only ever change to false.
- ENT-26: Every new agent gets a root of its own, `<agents root>/<id>/`, mode 700, made by the
  control room before the agent's first turn and stored as its `root`; every first-level entry of
  the agents root is an agent's id. The root holds `rw/` with the agent's `home/`, `tmp/` and
  `work/`, and beside it `files/` (its workspace), `run/`, `ssh/` and `secrets/`. The agent
  starts in `rw/work`. An agent without a root keeps the folders it had until it moves (ENT-27).
- ENT-27: An idle Claude Code agent without a root moves into one once, only by rename on one mount, when its working directory lies in the folder the control room made for it
  (at any depth, that folder listed as an extra folder or not) or in a worktree the control room
  made, or an extra folder lies in that folder: the folder the control room made to `rw/work`, its
  working directory staying the same subfolder, or the worktree to `rw/work/<its name>`; the
  sandbox folder's `home/` and `tmp/` to `rw/`, its other entries (`run/`, `ssh/` and the rest)
  beside `rw/`, the workspace's `secrets/` to `secrets/` and the workspace to `files/`; a folder the
  older layout lacks is made empty. An agent outside the sandbox moves the same way and keeps the
  user's home; its `rw/home` and `rw/tmp` are made empty when it had none. Each move has a kind,
  joined from its traits in this order: `linked worktree`, `nested cwd` (the working directory lies
  below the folder the control room made, which is neither it nor a writable extra folder),
  `extra folder` (only an extra folder lies in that folder, at any depth or read-only),
  `relocated session` (a project folder that moves holds a session that began in another folder,
  which the control room filed under the working directory's folder when the working directory
  changed), `unsandboxed`, `former home access` (the audit log records the user turning its home
  access off) and `own Docker` (Docker on); a move with none of them is `sandboxed scratch`. The nightly clean (RES-49) moves only a
  `sandboxed scratch` agent; every other kind moves only by the user's hand (ENT-28). An agent
  working in a folder the user gave it, a Codex or Gemini agent and a worktree with submodules or
  a relative git pointer (the rename would break them) stay where they are, listed with the
  reason. With Docker on, the engine's storage in the agent's home moves with `rw/home`. Each
  container's record and each local volume that binds a host path are read from that storage on
  disk, without starting the engine, each a plain file of at most 1 MB reached with no link;
  every path one binds, as the engine sees it (the old sandbox's view, where the agent's home was
  the user's home path), either stays where it is, resolves after the move through the links at
  the old paths (ENT-29) to the same file or folder, or needs the container made again: it is the
  old home or a folder above it, a folder above the old working folder or workspace, or a missing
  path right in the old home. A record Seti may not read (its folder or file belongs to an id of
  the agent's range) is counted, never taken as an empty engine: the plan says "its engine's
  records cannot be read by Seti: N entries unreadable". A move with a container or volume that
  needs making again, or with records Seti cannot read, is refused unless the user moves the
  agent with `--recreate-containers`. An unsandboxed agent's docker is the user's own engine,
  whose containers Seti does not read, and the plan says so; the control room never
  starts, stops, removes or recreates a container, volume or image. Extra folders outside what moves stay where they are and are mounted by their paths as
  before. The working directory, extra folders and repos inside the moved folder take their new
  paths. A symlink is left at each old path, so paths written into files resolve on the host, and
  goes when the agent is archived or deleted. Each main checkout in the working folder and its
  worktrees there are pointed at their new paths, then `git worktree repair` runs and git must still
  find every worktree there but those it had lost before the move; for a moved worktree, its repository's record (a plain file in the
  repository's `worktrees` folder, never through a link) and its `.git` file are read for the
  record, the control room writes neither, `git worktree repair` runs in the worktree in the jail
  (HST-2) and points the record at the new place, and git must list the worktree at its new
  place, not lost, and no longer at its old one. Every git pointer file the control room reads or
  writes, at a move, an undo or a recovery, is opened without following a link and must be, on
  the open descriptor, a regular file with one name at its own path below the root, the
  repository's git folder or the older layout's folder, with no link on the way; otherwise
  nothing is written and the move or undo fails. Only then does every Claude Code project folder of the working folder
  and the folders below it, with transcripts and auto memory, move to the slug of its folder's new
  path, where the runtime looks for that folder's sessions. A folder belongs to the folder whose
  slug is its name: exactly one of the folders its transcripts record as their `cwd` and the
  agent's own folders must have that slug, and every transcript in it must have run in the moved
  folder; one that cannot be told refuses the move. The database then records, in one
  transaction, the root and every stored path in the moved folders: the working directory, extra
  folders, repos, the worktrees the control room made, shares (real paths and root ids), the clone
  sweep's records, the folder settings
  files a sandboxed session could have written (so they stay held back) and dream trash items.
  Before the first change the control room writes a manifest of the old layout to
  `<data>/root-moves/<id>.json` (each renamed folder's entries with kind and size, each checkout's
  HEAD and branch) and records the move as `moving` with its whole plan. Until the move is recorded,
  or while it is recorded as `moving` or `stuck`, the agent starts no turn, session or dream, and a
  `stuck` one shows in Needs you with its reason. At start-up the control room takes back every
  `moving` move from its record and what the disk shows, step by step, last first; what it cannot
  take back is recorded as `stuck`. The move is refused unchanged while the agent runs, its session
  is open, one of its containers runs (named; an idle engine is stopped first and keeps its
  storage), a process works in or names one of its folders, or something in them
  changed within `move_quiet`; it is skipped, listed with the reason, when a folder is missing, a
  symlink, another user's or on another mount than the agents root, a destination exists, another
  agent that is not archived uses a folder it renames, has a worktree of a repository in one or
  shares a file in one, the root would be too
  deep for the agent's sockets, the user's `~/.claude.json` keeps MCP servers of its own for a
  folder that moves, the agent is archived or its sandbox shows the home folders (until the user,
  never the EA or an agent, turns home access off, ENT-8). A change that
  fails takes back every change before it, last first, so the agent is as it was; a move that cannot
  be taken back is recorded as stuck. Each move, refusal and failure is audited with paths, never
  contents. The agent's first turn after the move carries one line saying where its folders are now,
  that the old paths do not resolve inside its sandbox, and until when its `/tmp` and caches are
  kept; for an agent outside the sandbox, that its old paths link to the new ones, its home is
  unchanged and where its `/tmp` is now.
- ENT-28: The user, and never the EA or an agent (refused on the server), moves agents through
  `/api/root-moves` and `seti roots`. The dry run changes nothing and lists, per agent, moved,
  ready, waiting, skipped, stuck or undone with the reason; its runtime, whether it runs sandboxed,
  has Docker on, keeps its working directory, what it carries into `rw/work` (its folder or a
  worktree) and passed the check; its kind (ENT-27) and whether a move of that kind made since kinds
  were recorded passed the check; each folder's source, destination and size; its extra folders
  that stay mounted by their paths; and, while it has home access, the top-level home folders its
  sandbox shows and would lose; with Docker on, one line per container and bind volume: whether it
  runs or starts with its engine, each path it binds that resolves to a new place and where, why
  it needs recreating, and, for a compose project named after a folder that moves, the `-p` that
  keeps it. With detail (`seti roots plan --all`, or `plan <id>`) it also lists
  the folders outside the agent's own that its recent sessions worked in, read only from the
  working directory each transcript entry records, never from a message, and, per checkout, the
  worktrees git already lists as lost (their folder gone without `git worktree prune`). The move
  records those in its manifest, leaves them as they are and never prunes; its git repair fails
  only for a worktree git finds before the move and loses after it. A move of one agent waits
  for no quiet day but is refused while the agent runs, its session is open or a process uses its
  folders; it runs to its end on the server whatever the client does. `seti roots move --help`
  prints the checklist to follow before moving agents by hand. `move-all` takes only ready agents
  whose kind a move made since kinds were recorded passed the check and none of whose containers
  needs recreating or starts with its engine, holding every other ready agent with the reason;
  there is no override. It moves them one after another and
  runs the check on each right after its move; the first failed move, or failed check, whose move
  it then takes back, stops the run. An undo, while the agent is not archived, is recorded as
  `undoing` before its first change; it writes the git pointers back, renames the sandbox state a
  start wrote beside `rw/` back into the old sandbox folder, reverses every step last first and, in
  one transaction, gives every row of the agent that names a path in its root its old path again,
  rows written after the move included. A `rw/home`, `rw/tmp`, `run/` or `ssh/` the move made
  empty is removed when still empty, else renamed with what the agent wrote there into the old
  sandbox folder, made when missing. Before a rename back, its source and its destination's folder
  must be reached with no link but the move's own. It is refused while a move or an undo of the
  agent runs, while one of its containers runs (an idle engine is stopped first), when the working directory changed, when a rename back would follow a link, or when
  the root holds anything else. A stuck, cut-off move or
  undo is taken back from its record and the disk. The check runs no turn and starts no container:
  the root's folders, every link, every manifest path at its new place
  (transcripts no smaller; a socket, pipe or device may be gone, since it is a process's runtime
  state), every project folder at its new slug with its entries, the transcript
  the next turn resumes (the stored session under the working directory's slug) with its size, git
  in each clone at its old HEAD with no worktree lost that git found before the move (one lost
  before is listed as skipped), each share the public route would serve
  (not revoked, not expired) reads its file and has its page, an expired share listed as skipped
  with whether its content was dropped, and in the agent's own
  sandbox that the program a turn starts runs (`--version`) through the mounts a turn gets, a no-op
  runs, a turn starts in the working directory, the old working folder and workspace resolve, git
  works in a moved worktree, each venv runs by its old path, a hard link from the home cache into
  the working folder works and each path a container or bind volume binds that the move touched
  has the device and inode it had before the move (at its nearest existing folder when missing).
  With Docker on, the engine's records are where its next engine reads them, and the engine
  starts on the moved storage through the sandbox a turn gets, lists every container recorded
  before the move with none running (its row states how many it listed, and stands as the proof
  when Seti cannot read some records), and stops again, keeping its storage; when a container would
  start with the engine (`always`, `unless-stopped` not stopped by hand, or `on-failure` after a
  failed or cut-off run), the engine is not started and the check fails. For an agent
  outside the sandbox those checks run on the host as its turns start, without bwrap, in its
  working directory with its launcher's environment and none of its connections: the program a
  turn starts runs (`--version`), a no-op runs, a turn starts in the working directory, the old
  paths resolve and `TMPDIR` is `rw/tmp`; the
  model is never asked and none of the agent's code runs on the host. A pass is recorded. The
  session check fails for a runtime whose session the control room cannot check. Every move, by the
  nightly clean, by `move-all` or by id, takes only an agent ENT-27 allows; there is no override. An
  undone agent stays where it is at the nightly clean. Each is audited.
- ENT-29: A moved agent's sandbox, until the agent is archived, shows its old working folder and
  workspace as links to their new places (`rw/work` or the worktree's folder in it, and `files`),
  and honours a moved worktree's `.git` pointer as it does in the control room's worktree folder,
  only toward the repository its move recorded. The old home path (the user's home, where the
  old sandbox showed the agent's home) holds a link to each entry of `rw/home` that the sandbox
  does not mount from the host (toolchains, PATH folders and ssh files stay the host's, as in the
  old sandbox). No link sits at or above the destination of any other mount of the sandbox, the
  program a turn starts included, so an empty mount point the old sandbox left in the agent's home
  stays unlinked. The links are views, not mounts, so hard links and renames through an old path
  stay within the one `rw/` mount; `$HOME` stays `rw/home`.
- ENT-30: Nothing starts on an agent whose folders are being moved or put back, or whose move is
  recorded as `moving`, `undoing` or `stuck`: turns, warm sessions, dreams, terminals, shell
  commands, attachments, saves from Files, workspace sync, Clean and the nightly clean refuse or
  pass over it through one guard (`root-move-guard.ts`), with the reason.

### 3.2 Turn, session, workspace

| Turn kind | Started by                                        | Prompt author |
| --------- | ------------------------------------------------- | ------------- |
| `user`    | a message the user wrote, a retry                 | user          |
| `updates` | delivered updates with no user text               | control room  |
| `wake`    | background work reporting back in an open session | none          |

- ENT-10: A prompt record MUST carry what applies of: `auto`, `held`, `inputs` (count), `retry`,
  `interrupted`, `queued` (`waiting`, `delivered`, `removed`), `delivered_after`, `attachments`,
  `client_id`, `from`.
- ENT-11: Subagent status (`running`, `completed`, `failed`, `stopped`, `unknown`) MUST be
  derivable from the transcript's events alone.
- ENT-13: One process owns every open session. A second process MUST NOT steer them.
- ENT-14: A session stays open between turns; idle with no background work, it MUST close after
  `idle_close`.
- ENT-15: Every new process for an agent MUST resume the stored `session_id`; a change of sandbox,
  credential, tool level, access or working directory MUST apply this way from the next turn.
- ENT-31: A session the runtime no longer has MUST NOT leave the agent unusable. When the control
  room sees before a start that the runtime's transcript of the stored session is gone (Claude
  Code's sessions folder holds no transcript of it under the working directory's project folder),
  or the runtime refuses the resume because it has no such session (Claude Code's
  `No conversation found with session ID`, Codex's `no rollout found for thread id`, Gemini CLI's
  `Invalid session identifier`), it MUST start a new session in the same folders with the same
  setup and hand it the messages that waited, each once, the first after a brief of the agent's
  work built as RT-15 builds it (DLG-4). The transcript shows one quiet note that the earlier
  conversation could not be resumed and the agent continues in a new session with a brief; the
  turn does not fail and raises no error, Needs you item or push, a pending rewind is refused, and
  Seti audits it as `task.session_lost` with the runtime, the session and whether it was seen
  before the start or in the refusal. Any other resume failure fails the turn as before. An agent already in the error
  state for this reason takes the same path on Retry and on its next message.
- ENT-24: An MCP server or plugin the user turns on or off for an agent with an open process
  (its switch, its MCP choices, or Allow on its request) MUST reach that process without the user
  restarting it. Switches flipped within `tools_gather` reach it together. Where the runtime loads
  it live without skipping a step a start takes (a plugin into an unsandboxed Claude Code process,
  between turns) it loads in place. Otherwise the process restarts once it is idle (no turn, no
  background work, nothing waiting on the user), resuming its conversation as ENT-15 does; a busy
  agent keeps it waiting. A server turned off MUST also leave the running process at once where the
  runtime takes rules live (its tools are denied from the next call). Seti then reads how the
  servers connected and writes one chat line ("Restarted to load linear; conversation kept",
  "lint-kit tools added", with "NAME did not connect: REASON" for a failure, the reason the
  server's card and the agent's access show), audits it as `task.tools_reloaded` with the names
  and reasons, and tells the agent once: in the answer to its request, else before its next turn.
  A failure is not a Needs you item. An agent without an open process gets the plain line and the
  next start loads it. Only the user's own switch or Allow starts this; it reaches nothing a
  start would not.
- ENT-25: An agent's access MUST NOT offer a switch for a plugin's MCP server or a claude.ai
  connector that no probe lists, since nothing installed brings it. A server missing from the
  agent's latest session because the agent has its plugin off MUST say so by the plugin's name
  ("The acme plugin is off for this agent"), styled as an off state rather than a failure, with a
  Turn on button that sets the plugin's own switch for the agent as that switch does.
- ENT-17: Workspace: `id`, `name` (at most 60, unique ignoring case), `position`, `created_at`. An
  agent started without one joins the first by position. The last workspace, and one holding any
  agent (archived included), MUST NOT be deleted.
- ENT-32: An agent MAY sit in one list folder of its workspace: `folder`, a path of at most two
  names joined by `/` ("Customers/Acme"), each 1 to 32 characters on one plain line, with no `/`
  at either end. Case is kept and paths compare ignoring case. There are no folder records: a
  folder exists while an agent of the workspace names it. The user, or the EA, sets it through
  the agent's update (`folder`, null for none), audited as `task.folder_changed`; archiving,
  restoring and a move to another workspace keep it. `POST /api/workspaces/<id>/folders/rename`
  (`from`, `to`) renames a folder for every agent in it and in its folders, archived ones
  included, as one `workspace.folder_renamed` entry, and is refused whole (400) when a folder
  would nest three deep. While an agent of the shown workspace has a folder, the agent list keeps
  Needs you at the top as it is, listing every agent that needs the user, and shows the rest as a
  tree in place of Running and Idle: folders alphabetically as headings that fold, each with a
  chevron, its name, how many agents it holds and, when some need the user, a diamond with how
  many, kept while folded; second-level folders one step inside; the agents in a folder running
  first, each part in list order; then the agents in none under no heading. Folds are kept per
  browser, and going to an agent opens its folder. A filter lists its matches flat as before and
  matches folder names. Move to folder, in the agent's settings and its More menu or actions
  sheet, suggests the workspace's folders as the user types; on a desktop a row dropped on a
  folder moves the agent there and one dropped below the folders takes it out; a folder
  heading's menu renames it. With no folder in the workspace the list is unchanged; the rail and
  the grid show no folders.
- ENT-23: A role is a context text the user writes, at most one per agent; peers see its first
  line. Seti ships no roles of its own, only example texts the user may add as roles (ENT-27). A
  role MAY name a runtime and a model; only the user sets
  them. A start MAY name a role, which links it; a name no role has MUST be refused with the names
  of the roles there are. The role's runtime and model apply where the start names neither, and
  while that runtime cannot start an agent the start runs on the default and its setup says why.
- ENT-27: Seti ships two example roles as text, a PR reviewer that reads a pull request and comments
  on it, and a researcher that investigates a question and writes a report to its Seti workspace.
  Each is generic: it names no person, host, repository or provider. No migration or startup step
  adds one; an example becomes a role pack only when the user, or the EA on the user's word, adds
  it (`POST /api/context/examples/<id>`), and it is then the user's own pack, changed and deleted
  like any other. An example whose name a pack already has MUST be refused (409) and the pack left
  as it is. With no roles, the Roles list says in a sentence what a role is and offers each
  example and a blank role; with roles, an Example roles menu beside New role offers the examples
  no pack has the name of. The EA's `list_context_packs` names the examples not added yet, and its
  `create_context_pack` takes `example` to add one.
  Why: a fresh install had no roles and nothing to start from.
- ENT-33: Export (`GET /api/tasks/<id>/export`) MUST answer one gzip file of JSON lines, the
  agent file: a manifest first (`format` `seti-agent`, `version` 2, the Seti version, `runtime`,
  `model`, `title`, `created_at`, `exported_at`, `repos`, each GitHub clone in the agent's folder
  by its path inside it, `owner/repo` and branch, and `part` with `since`: `whole` with no time,
  or `since_compaction` with the time of the compaction the file starts at), checked against the
  schema an import holds it to, then the lines of the agent's Claude Code transcript the
  conversation needs to resume: user and assistant lines, compaction boundaries and prompts
  queued during a turn. Each kept line carries only the keys its type allows (its ids, links,
  time, Claude Code version, sidechain and meta marks, and its message), and each block in a
  message only its own keys: text, tool calls, tool results with their text, and the reasoning
  the API signs (`thinking`, `redacted_thinking`). Every other line type (progress, summaries,
  hook summaries, memory and other attachments, file backups, titles, tags, modes, settings),
  every other key (working folder, session id, branch, permission mode, tool-result copies) and
  every other block (images, documents, citations) stays behind, and a compaction boundary's
  text is replaced by a fixed `Conversation compacted`. Beyond that, a line carries only what
  the chat shows: meta lines, lines shown only in Claude Code's transcript view, prompts the
  chat hides or rewrites (those led by a tag such as a system reminder or slash command output),
  queued prompts of any mode but `prompt`, and text beside tool results stay behind. Signed
  reasoning travels though the chat hides it: the API checks its signature, so it reaches the
  model only as the model wrote it, and a turn continued across a tool call needs it. Text the
  chat renders as nothing, such as an HTML comment in a message, still travels. A compaction
  summary travels: resume needs it and the chat shows it whole, even when it quotes a slash
  command; a summary the file cannot carry whole refuses its part rather than being left out, and
  a part from a compaction with no summary is refused (409). The file ends at the agent's last
  finished reply, an assistant reply in text, or at a compaction summary, with every tool call
  before it answered, so an agent exported right after a compaction keeps everything up to its
  summary and the next message starts a new turn; a part with no such end is refused (409). A user or
  assistant line that fails these checks for another reason, such as a time outside the
  window, refuses the export (409) with its line number rather than vanishing; a line that
  names itself as its parent is exported with no parent. Seti builds the lines in one pass in the order they were written: a
  dropped line hands its children its nearest kept parent, resolved as it is read; a link to a
  line not read yet resolves to none; and a repeated uuid drops the later line, so the chain holds and the work
  stays linear. Credentials of known shapes in the text are redacted as transcripts are. The file
  holds no folder contents, settings, access, permission rules, stored credentials or connection
  values, environment, group chat or other agent's conversation; a stored value that a tool
  printed in the conversation without a credential's shape stays in it. The transcript is read
  only as a regular file in a plain folder, never through a link, FIFO or device (409), only up
  to the size it had when opened and at most 4 GB on disk, in positional reads split on bytes
  that yield to other work, and within five minutes. Claude Code's transcript only grows, since a
  compaction adds a boundary and a summary without removing anything, so the caps apply to what
  the file keeps, not to what Seti scans. A first scan counts what each candidate part keeps: the
  whole conversation, and the part from the last compaction boundary on. The file holds the whole
  conversation when it fits what an import takes (ENT-34) and holds no line Seti cannot carry;
  otherwise it holds the part since the last compaction, its boundary and summary first with no
  link before them, which is all the agent's model remembers on this install too; a second scan
  builds that part and checks it again. A line over 8 MB is never joined into text: one that
  opens with the type of a record outside the conversation's chain, such as a file backup, is
  skipped wherever it lies; any other is skipped before the exported part and refuses the export
  inside it (409, with its line number).
  When neither part fits, the export MUST be refused (413) with words that say what helps:
  compacting the agent, after which the file holds the conversation since that compaction. The
  response names the part in `X-Seti-Agent-File-Part`. An agent of another runtime, or with no
  transcript yet, MUST be refused (400, 409), and its More menu and actions sheet show no Export.
  An agent in a turn (running, or waiting on the user) MUST be refused (409): let it finish or
  stop it first. One export runs at a time across Seti: a second export of the same agent, or of
  another while one runs, MUST be refused (409) with a message that says which, and the agent's
  Export shows Preparing and takes no click while its file is prepared.
  Each export is audited as `task.exported` with the part, the sizes and counts, never the text. Only the user exports: the EA, agents, mods and paired devices MUST be refused (403) on
  the route, so the EA has no tool for it, and so is a request a browser does not mark as from
  Seti's own page (`Sec-Fetch-Site` other than `same-origin`, or none on a cookie session).
  Why: an export carries the user's conversation out of Seti, which is the user's call, as a
  share link is, and it reads a file the agent can write, so no other page may start one.
- ENT-34: Import's From file (`POST /api/sessions/import-file` with an `upload_id` from
  `/api/uploads`, and an optional `workspace_id`) MUST treat the file as untrusted input from
  another machine: at most 25 MB sent, 128 MB unpacked, 100,000 lines and 8 MB a line; the
  manifest checked strictly (unknown keys refused; times are ISO; a repo path is `.` or plain
  names, each starting with a letter, digit or underscore; a branch, slug, model and version are
  plain words with no spaces; `part` and `since` agree); versions 1 and 2 are read, a version 1
  file holding the whole conversation, and any other format or version is refused whole with the
  version named. Every line of a version 2 file is exactly as an export writes one: a line of
  another type, a key its type or block does not allow, content the chat would not show
  (ENT-33), a time that is not ISO or lies before 2020 or more than a day ahead, a repeated uuid,
  a parent that is not an earlier line, a conversation that does not end at a finished reply or
  a compaction summary, or a file from a compaction with no summary refuses the whole file
  (400). A version 1 file, written before export cut what the chat hides,
  is cut on import as an export now cuts and ends at its last finished reply, since cutting only
  removes; a line it cannot carry still refuses it. Nothing in
  the file chooses a path, an id, a setting or an access: the new agent gets generated ids, a
  fresh folder of its own as a new agent does (TURN-9), the Claude runtime, and the install's
  defaults for credential, sandbox, Seti control, access and context packs, exactly as an agent
  started with no choices. Seti writes the conversation as a new session file in the project
  folder of that folder, readable by the owner alone and never over an existing file, builds the
  chat from it as a session import does, and leaves the agent idle; a file whose conversation
  shows nothing is refused. The chat's first line says the agent moved and how much came along:
  its whole conversation, or the conversation since its compaction at the manifest's time, with
  earlier messages known only through that compaction's summary. A load that fails partway MUST take back what it made: the task row,
  the agent's folder, the session file and a project folder it created. The agent's context MUST
  start by saying it moved from another Seti, that its folder started empty, and which
  repositories to clone on which branch. The staged upload is removed either way. Each load is
  audited as `task.imported_file` with the part, sizes, counts and repositories, never the text.
  Only the user loads a file: the EA, agents, mods and paired devices MUST be refused (403).

### 3.3 Requests

| Entity                                                                                   | States                                                      | Holds agent | Settled by                                   |
| ---------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ----------- | -------------------------------------------- |
| Permission request (`tool`, `repeat`, `review`)                                          | `pending`, `allowed`, `denied`, `cancelled`                 | yes         | user; Away denies (AWAY-2)                   |
| Question (`choice`, `yes_no`, `secret`)                                                  | `open`, `answered`, `dismissed`, `expired`                  | ATT-4       | user; EA relays, not `secret`; Away (AWAY-3) |
| Change request (`allow_host`, `api_key`, `mcp_server`, `shared_tool`, `command`, `desk`) | `pending`, `allowed`, `denied`, `expired`                   | yes         | user                                         |
| Knowledge note                                                                           | `proposed`, `approved`, `rejected`, `stale`                 | no          | user                                         |
| Delegate ask (EA or mod)                                                                 | `pending`, `allowed`, `denied`, `expired`, `done`, `failed` | no          | user                                         |

- ENT-20: One read MUST list every pending request by kind (`questions`, `access`, `plans`,
  `tools`, `notes`) and MUST offer no way to answer; each kind is answered on its own route.

### 3.4 Update

- ENT-21: An update has `source`, `kind`, `subject`, `title`, `body`, `url`.

| Source      | Kinds                                                                                         | Starts a turn in `wake` |
| ----------- | --------------------------------------------------------------------------------------------- | ----------------------- |
| `pr`        | `ci_failed`, `ci_passed`, `review`, `comment`, `conflict`, `merged`, `closed`                 | yes                     |
| `channel`   | free text from the event                                                                      | yes                     |
| `thread`    | `reply`                                                                                       | yes, a bot's never      |
| `agent`     | `idle`, `error`, `stopped`                                                                    | yes                     |
| `seti`      | `allowed`, `denied`, `expired`, `back` (AWAY-6), `answered` (LVL-24), `work_stopped` (RES-10) | yes                     |
| `team`      | `mention`, `direct`, `broadcast`                                                              | by CHAT rules           |
| `workspace` | `rejected`                                                                                    | no                      |

- ENT-22: Update state is derived, not stored: waiting (newer than the last prompt the agent
  read), held (`with_message`), dismissed, quiet (PR-4), read.

### 3.5 Runtime

- RT-2: Every runtime MUST offer a resumable session id, an interrupt, and a stream that marks
  each turn's end and each tool call's start and end. It MUST start through the control room's
  launcher with no credential but the placeholders the launcher sets, and MUST refuse to start
  where the launcher cannot start it.
- RT-6: The transcript stores each runtime message unchanged and serves neutral events computed
  from it. Event types and tool kinds (`shell`, `read`, `edit`, `search`, `web`, `mcp`,
  `subagent`, `question`, `plan`, `think`, `other`) are closed lists. A message with no mapping
  is served as `vendor` and MUST NOT break the rows around it. A client asks for events with
  `wire=events` on transcript pages, messages and streams; without it, runtime rows come as
  stored. Every tool call that starts ends by its turn's end or as background work: a call a
  stop cut before it ran ends as `cancelled`, which reads as stopped, not failed. A session
  start MUST name the MCP servers the agent was given: a runtime that starts them after the
  session reports each later state as `server.status`, which the start's line counts as it now
  stands; one that reports no state lists them as `requested`.
- RT-7: Delegates and mods receive neutral events only.
- RT-8: A runtime declares dreams, or none: where its agents' sessions keep memory, and a session
  that resumes nothing and saves nothing, with the runtime's read, search, edit and shell tools and
  the control room's own, and no question tool, subagents, web tools, plugins, hooks or tool
  servers of the user's. Every tool call passes the control room's gate first, which allows or
  denies it and never asks; the runtime's own memory consolidation is off in it. It also says how
  to read the session's cost so far from the runtime's messages.
- RT-9: A runtime besides the default is off until the user turns it on. Its status reads off,
  installing, failed with a reason the user can retry, no key, or ready. While it is not ready, a
  new agent or session on it MUST be refused with that reason; its agents stay readable. A runtime
  that needs a model key MUST also refuse a new agent whose credential holds no connection for
  that key, and its status MUST read "no key", not ready, while the default credential holds none.
  The status MAY name the one connection for that key the default credential lacks, but nothing
  but the user changes a credential or connection for it. Only the user changes a runtime's
  settings, including whether the rules decide its calls (on by default, PERM-2), and each change
  is audited. The control room MUST offer a new agent the models of the
  default runtime always and those of another runtime only while that runtime can start one; the
  runtimes it offers MUST be readable with their models and efforts. A runtime that is on but
  failed is a fault, never omitted in silence: `GET /api/runtimes` lists it under `failing` with
  its reason, message, pinned version and one-line fix, and so do the EA's and agents' reads of
  the runtimes. An off runtime is never a fault. Each runtime's program, version, default model
  and sign-in kind MUST be readable in one place, with no secret value.
- RT-10: A new agent's start MAY name a runtime, a model and an effort. A model alone MUST pick the
  one runtime that offers it, and a start naming neither runs on the default runtime with the
  user's default model. A model no runtime offers, a runtime and model that disagree, and an
  effort the model does not take MUST be refused with the reason, naming the offered models. A
  runtime's models are the ones it reports for the account, else its stable aliases. An agent
  started on a model and effort MUST run every session start, restart and resume on them; a
  fallback switch (RES-14) lasts until the next session start.
- RT-11: Turning a runtime on installs the version the control room pins, in the background;
  pressing Retry and the control room's start while the runtime is on are the only other
  triggers, and the EA and agents can trigger none of them. The install contacts only the host
  the pin names, MUST check the downloaded package's sha512 integrity and then the sha256 of the
  program and of each helper program the pin names (Codex's code mode host), or of the whole
  program folder where the pin names one digest for it (Gemini CLI's bundle), all from the pin,
  and MUST discard what it fetched and never run it when any differs. The program and its
  helpers land alone in a folder of the control room's own data, one folder per version, read
  and run only, which a sandbox mounts read-only; a folder missing a helper is fetched again. The install resumes a cut
  download, fetches once however often it is asked, and records each install and failure in the
  audit log with the version and checksum. A user MAY name a program of their own instead, for a
  machine without network access; it MUST report the pinned version, and nothing is fetched for
  it. Its version is the one plain version word `--version` prints (digits, dots and at most 30
  letters, digits, dots, plus or minus signs after them); nothing else it prints is kept, and a
  program that prints no such word counts as not running. While it is missing or reports another
  version the runtime reads failed with both versions,
  and Settings, Runtimes offers the two fixes beside the reason: Seti's own copy, which clears the
  named program so the control room installs and checks the pinned version, and Change path,
  which opens the field to name a program of that version. Neither happens on its own: clearing
  the program decides which program agents run, so only the user does it, and the EA and agents
  are refused as for every change of the runtime's settings.
- RT-12: When an upgrade moves the pin, the control room installs the new version at its start if
  the runtime is on. A running session keeps the program it started with until it ends or
  restarts; a version folder no running program uses, and that the settings no longer need, is
  removed, as is every copy once the runtime is off or runs a program of the user's. Nothing
  outside the control room's own folders is removed. A move breaks every install that names its
  own program for that runtime, so the commit that moves the pin of a runtime that takes one MUST
  carry an `Upgrade-note:` footer saying so, which the release's upgrade notes repeat; a test
  over the history holds every such commit to it.
- RT-13: A runtime declares whether it loads the user's MCP servers and connectors, Seti's
  plugins and a compaction rule, and which parts of that rule it does not honour, whether it can
  run outside the sandbox, fork a side chat, dream, rewind, run background subagents of its
  own, take Bypass, take slash commands of its own, and take an answer to a held call that
  carries more than yes or no (an edited input, a deny's note); `GET /api/runtimes/capabilities` serves each runtime's declaration. For an agent whose
  runtime lacks one, its settings show the control as not on that runtime instead of a working
  control, counts leave those items out, its `task.md` and system prompt do not offer them, and
  the server refuses the change with the reason. A control the runtime honours in part says which
  part it does not. An agent whose runtime has no subagents is pointed to helper agents instead,
  in the Seti guide.
- RT-14: A runtime whose model can summarise its reasoning MUST ask for the summary, so its agents
  show their thinking as the default runtime's do. Reasoning the model seals for its own next call
  MUST NOT be stored, served or shown by the control room.
- RT-15: The user, the EA after the user's yes, or an agent at `full` MAY move another agent to a
  runtime the user has on (the model menu, `POST /api/tasks/:id/session/restart` with `runtime` and
  an optional `model`). The move MUST keep the agent, its title, folders, links, transcript and
  cost; MUST start the new runtime's session afresh, or resume the session the agent last had on
  that runtime; and MUST give the agent a brief of its work (DLG-4) once, with its next message.
  Naming the agent's own runtime changes its model instead (RT-21). A move MUST be refused to a
  runtime that is off or whose key the agent's
  credential lacks, to a runtime that runs only sandboxed while the agent runs unsandboxed, on
  itself (LVL-5), and while a turn runs unless `interrupt` stops it first. Background work ends as
  on a restart, and Bypass ends on every move. A move MUST NOT change the agent's sandbox,
  credential, Seti control or other access. A move the EA or an agent makes MUST NOT leave the
  agent's approvals looser than before it: the agent stays held to the approvals of the runtime
  it left (as DLG-3 holds a helper). The user's own move takes the new runtime's usual approvals.
  The brief arrives with the agent's next message; a move starts no turn by itself. Each move is
  audited as `task.runtime_changed` with the runtimes, the model and who moved it.
- RT-16: A runtime that runs some calls without asking, before the control room's gate sees them,
  MUST say so where the user turns it on and under the start box when it is picked: which calls,
  and that the sandbox is what limits them. The control room MUST offer a model for new agents
  only once it is proven: a run against the provider's own API has passed each feature of the
  model proof through the control room (chat, edit, allow, deny, the runtime's no-ask mode,
  question, control-room tool, connection, stop and resume, update, restart, Continue on and
  usage), or the feature does not apply: to its runtime, or Continue on while one runtime is set
  up. The results are tracked with the code, one row per runtime, model and feature with its
  outcome, reason, date and runtime version, and one function decides from them what is offered,
  for every list, picker and default the user, the EA or an agent sees. The server MUST refuse a
  start, a role's model, a second opinion, a move (RT-15) or a default model on a model that is
  not offered, with a plain reason. A runtime with no proven model starts no agent; where the user
  turns it on and where it would be picked it says that no model has passed the checks yet and
  that `pnpm prove --runtime <runtime>` records them, or, where the user turns it on and every
  model fails only the same one check, names that check. Its settings say nothing more while no
  model it knows failed a check; otherwise one muted line names the models that failed, with the
  checks each failed behind a Details disclosure that starts closed. Rows for a model the runtime
  no longer lists are ignored. An agent already on a model no longer offered keeps running on it and its settings
  say, without alarm, that the model is not offered for new agents; a stored default model no
  longer offered falls back to the runtime's first offered model, or none, audited once.
- RT-17: The user MAY add an OpenAI-compatible endpoint (Settings, Runtimes, Custom endpoints,
  `POST /api/runtimes/endpoints`): a name, an https base URL on the default port under a host
  name, the model id it serves, a key, a context window (32k tokens unless given) and whether the
  model reads images. Only the user adds, edits (`PUT /api/runtimes/endpoints/:name`) or removes
  one: the server MUST refuse the EA, agents and mods (403). The key MUST be stored as a connection
  of its own, `endpoint_<name>`, which adds a bearer header on the endpoint's host and which no
  credential carries; adding, editing and removing are audited as `system.runtime_changed` with
  the name, model, host and connection, never the key, and removing deletes the connection. An
  edit takes the add's fields under the same rules; the key is never returned, an empty key keeps
  the stored one, and the audit records only whether it changed. A new base URL host MUST replace
  the old one in the connection and in the grants of the running agents on the model at once; a
  new model, context window or images setting reaches each agent at its next turn, and the
  endpoint's row says so in its Edit hint while agents run on it. A rename MUST be refused (409),
  naming them, while agents not archived or roles run on the endpoint's model. Codex agents run on it through the Responses API. Its
  model is offered as `custom:<name>` on Codex while Codex is on and installed, with or without
  an OpenAI key, after the proven models, marked as the user's own and not proven by Seti, with
  that reason in a quiet label's hint and under the start box, never in an error style. It is
  outside the proof (RT-16) and never recorded there; `pnpm prove --endpoint-env-file <path>`
  runs the features against one on demand, with a Claude home of its own so none of the user's
  files reaches the model, and prints the table with the file's values masked; that home holds
  a CLAUDE.md of a typical user's size and one MCP server on by default whose tools would fill a
  small window alone, and the run includes a first turn on top of them (RT-18). Only an agent
  whose model is the endpoint's holds its connection and reaches its host (EGR-17). Codex is
  given the window and compacts at 80% of it, or earlier when the agent's compaction rule sets a
  lower share; the rule's own window never applies to an endpoint's model. One command's output
  is cut to a thirty-second of the window, counted as Codex counts, four bytes a token. An input's
  images are left out for a model that reads none, with a line in the input saying so. An agent
  whose endpoint was removed cannot start a session, with a plain reason. The runtimes status
  lists the endpoints and offered custom models without the key, which the EA reads.
- RT-18: An agent whose model has a declared window (RT-17) MUST start within it. Seti's own
  part of its request (its instructions and seti tools) MUST stay under 15% of the window: past
  that, the agent gets only the seti tools for itself, its files, questions and change requests
  (`get_task`, `set_status`, `set_working_directory`, `send_file`, `ask_question`, `ask_secret`,
  `request_change`, as far as its Seti control allows) with a line naming them, then Seti's
  sections are dropped in this order until it fits: the knowledge index; imported context and
  mods' context; the built-in Seti guide (the user's own packs stay); the note on servers that
  are off; the memory and CPU caps. The sandbox, connection, house-rule and question sections
  always stay. Below 128k tokens the user's MCP servers that are on only by default start off
  for that agent and the start box says so; a server chosen for the agent still starts. When the
  user's own instructions alone leave no room under the compaction limit, the start box says
  which part is too large and by how much ("Your instructions use about 41k of this model's
  64k"). `GET /api/tasks/:id/context` lists the parts of the agent's first request with
  estimated tokens, largest first. A turn that any model refuses for its window MUST show a plain
  line naming the window when the error states it, the largest parts and what to do, with the
  raw error folded under it.
- RT-19: The built-in compaction rule MUST compact automatically against a 400k-token context
  window, with no Compact at and Seti's summary sections as its instructions. It applies while
  the user has saved no rule of their own: an install that never saved one follows it, and a saved
  default rule and an agent's own rule are kept as they are. Claude Code takes the window as
  `autoCompactWindow` and caps it at the model's own window, so a model with a smaller window
  compacts against its own. A runtime that takes no window without Compact at (RT-13) MUST start
  under the built-in rule exactly as under a rule that leaves the window to it, and a declared
  window (RT-17) keeps its own limit.
- RT-20: The control room MUST keep its agents' sessions from the runtime's own clean-up of old
  sessions while they can be resumed. Every Claude Code process it starts sets `cleanupPeriodDays`
  to 3650 days, so none of them deletes a transcript a month old; Gemini CLI's
  `general.sessionRetention` is off in Seti's settings; Codex deletes no thread by age. The cost is
  the disk the transcripts take, which stay until the user removes them. Claude Code run by the
  user outside the control room applies its own setting to the same sessions folder, so ENT-31
  still applies.
- RT-21: The model pill in an agent's message box shows its model with its runtime's mark and
  opens one menu: every runtime the user has on with its offered models (RT-16), the agent's own
  runtime first with the model it asked for checked, then Session settings. A model of another
  runtime moves the agent (RT-15) after the Continue on question. A model of its own runtime,
  its default model included, restarts its session on that model (TURN-15) after a Switch model
  question that says the conversation is kept, that background shells, processes and subagents
  end, and that a running turn stops first: `POST /api/tasks/:id/session/restart` with the
  agent's own `runtime` and the `model`, which keeps the runtime, the session, Bypass and every
  access, sets the requested model and drops a picked effort. The server MUST refuse the model
  the agent already asked for and one its runtime does not offer. The change is audited as
  `task.session_restarted` with the model and the model it replaced. The EA and an agent at
  `full` change it the same way, with the user's yes for the EA. A runtime that is on but failed
  (RT-9) shows in the menu as a muted group with its mark, "Cannot start." and the reason, and a
  Settings item that opens Settings, Runtimes; it comes first when it is the agent's own. The
  start box's and a role's model list show it the same way, so a list never just gets shorter.
  Settings, Runtimes, the model lists and an agent's Session settings show each runtime's mark
  in the text colour beside its name. Codex uses its cloud mark in agent details.
  Agent navigation rows omit the Codex mark.
  Custom endpoints use plain icons.
- RT-22: The control room MUST tell the user once when a runtime that is on cannot start. At its
  start, and each minute after while a runtime it installs there is still installing, it compares
  each runtime with what it last saw, kept across restarts: a failure it has not told about yet
  is pushed to every device with the fix and audited as `system.runtime_failed`, and a pin that
  moved past the user's own program says so ("Codex needs X after the upgrade": the version the
  program reports and the one this control room needs). A failure that clears and comes back is
  told again; the same failure is not. A page raises one failure notice for each failing runtime
  (ATT-34) with Settings, which stays until dismissed and is not raised while Settings, Runtimes
  is open, where the failure already shows. Needs you is not used for it (ATT-3): an agent on the
  runtime that is sent a turn fails with the reason and its fix, as its failed turn reads, and
  its Session settings say "Cannot start" with the reason and a way to Settings, Runtimes. An
  agent's read of the runtimes never carries the user's program or its output: a failure of the
  user's own program reads to it as a fixed line saying only the user fixes it.

### 3.6 What an agent is given

- KIT-1: The user's own instruction file reaches an agent read-only on every runtime that reads
  instruction files, and a folder's instruction file (`CLAUDE.md`, or for Codex `AGENTS.md`
  first) is read from the agent's folder as its input (HST-1). Both MUST come below the control
  room's own instructions: in the conversation as project instructions, never in the system or
  developer instructions. A runtime folder the agent can write MUST NOT carry instructions into a
  later session.
- KIT-2: The user's own skills reach an agent read-only on every runtime that takes them. A
  runtime that would offer skills from a folder the agent can write (its home, its runtime's
  folder or its working folder) MUST NOT offer them; the control room lists the user's skills in
  its own instructions instead, and the runtime's own skills folder starts empty in each process.
- KIT-3: The user's tool servers reach an agent on every runtime that takes their transport, with
  the filter a sandboxed agent's servers pass: no value of their own, or a remote server the egress
  proxy signs on its host. A local server runs inside the agent's sandbox, never in the control
  room. Every call to a user's tool server MUST pass the control room's gate whatever the tool or
  the runtime says of it; where rules decide, a call runs unasked only when an allow rule names
  its server or tool from the control room, the user's settings, or a folder settings file the
  agent could not have written (SBX-14). A server definition the agent writes MUST NOT load. A server the
  agent's runtime cannot use MUST show in the agent's access with the reason, and never count as on.
  A server URL has a value of its own when it holds a user name or password, or a query parameter
  whose name says it holds a credential or whose value looks like one (a known credential shape,
  or long and random); such a server MUST stay out of the sandbox even when the proxy signs it,
  and any other query MUST pass unchanged. An enabled server the agent's sandbox leaves out MUST
  show in the agent's access as not in the sandbox with the reason, whatever its latest session or
  the host's probe reports; the reason names a parameter, never its value.
- KIT-4: Only the user gives an agent a further folder or takes one off, from the agent's settings;
  the EA, agents and mods MUST be refused (403) in the server, and each change is audited with the
  folder, whether it is read only, and who made it. A folder is read only unless the user turns
  that off. The control room MUST refuse a path that is not absolute, not an existing folder,
  hidden, the user's home or above it, the control room's data, a credential store or a path the
  sandbox hides, the folder that holds every agent's own folder, or one inside a folder the agent
  already has. The change applies when the agent's next turn starts its session again; a turn
  that runs keeps the folders it started with. The agent's runtime gets each folder as a further
  directory, so the skills, commands and subagents in it load.
- KIT-5: Every agent's search path, sandboxed or not, starts with a `git` of the control room's
  own, read-only inside the sandbox, that adds `--filter=blob:none` to a `git clone` from
  github.com, gitlab.com, bitbucket.org or codeberg.org over https, http or ssh, unless the clone
  sets a depth, shallow limit, filter, bare, mirror, reference, shared or local option, or uses an
  option the shim does not know. Every other command, and every argument, MUST reach the real
  `git` unchanged through exec, so exit codes, signals and standard streams are git's own; the
  shim MUST NOT read, log or pass a credential and MUST NOT find itself or another copy of itself
  as the real `git`. The agent's instructions say clones are blobless and how to fetch every old
  version (`git fetch --refetch --no-filter origin`).
  Why: a blobless clone of a large history is about a third of the size and time of a full one.
  Other hosts keep full clones because a server that offers filters under protocol v0 without
  serving any object by id fails the clone's checkout.

### 3.7 Evidence ledger

- SRC-1: The control room keeps an evidence ledger per agent. When a tool call ends well and an
  adapter recognises it as a read from a source system (a Slack tool server's channel, thread and
  message search reads; a Linear tool server's issue, issue list and comment reads; `gh pr view`,
  `gh issue view`, `gh pr diff` and `gh api` GETs of pull requests, issues, comments and reviews),
  it records one
  row per item read: the source kind, its container (channel, repository or team), the key a cited
  link is matched by, its permalink, its time and a pointer to the tool result in the stored
  transcript. The ledger MUST NOT copy the item's text: it reads the result as the transcript
  stores it, so credential redaction applies, and it reads both runtimes from neutral events.
- SRC-2: An adapter reads only the structure the source's server writes: fields at their fixed
  places, the counts the answer states, and the ids the call asked for. An answer that does not
  fit gives no item. A shell line is read as the outward check reads it, past `cd`, wrappers and
  variables given one literal value; a gh read whose repository or number the shell computes
  gives no item, nor does any gh write, a line that sets `GH_REPO` or `GH_HOST`, or a read whose
  output goes to a file. A read whose output is filtered (`--jq`, a pipe) or shares the result
  with other commands is recorded under the repository and number its own words name, and only
  when the result is not empty and holds no gh error. Its text is the whole result when the line
  prints that one read alone, through a jq program with no literal, variable, environment or input
  and pipe filters that only cut, order or count; otherwise the item has no text, so no quote
  verifies against it. A permalink is the one the answer states, else one built from
  parts the call and answers stated (Slack: the workspace host the agent's Slack answers stated, the
  channel and the `ts`; Linear: the workspace URL key that issues' own `url` fields in the agent's
  Linear answers stated, the identifier and a comment's id; GitHub: the repository and number);
  one that cannot be built so stays empty and is never guessed.
- SRC-3: An agent's ledger follows its transcript: archiving removes it, restoring reads it again
  from the restored transcript, and deleting the agent or a transcript row deletes its items.
- SRC-4: A client MAY ask which ledger item each link of an agent's message names; the answer
  comes from that agent's ledger only and carries the item's kind, container and its name when
  known, time and permalink, never its text. A link names an item by its key, else the thread or
  channel that holds it, else the pull request or issue that holds a comment. A quote tied to the
  link is verified when, normalised, it stands in the item's text: Slack and Markdown markup cut to
  their text, HTML entities decoded, quote marks, bullets and heading marks at a line's start,
  emphasis marks, backslashes, `@` and quotation marks dropped, white space collapsed. Parts a
  quote separates with an ellipsis must appear in order, and a quote under 12 characters never
  verifies. A client shows a verified quote with a quiet mark and any other with none, never as an
  error.
- SRC-5: A Slack message permalink, or a GitHub pull request, issue or comment link, that names no
  item and whose id appears in no tool result, prompt or update of the agent's transcript (its own
  replies and calls do not count) is reported as not read by the agent; a client says so in muted
  text. An agent with no transcript rows gets no such report.
- SRC-6: An agent MAY search its own ledger by words, kind, container and time with
  `find_in_transcript` (`where` set to `sources`). Each item comes back once, newest first, with its
  place, time, permalink and exact text from the transcript, cut at 2,000 characters. At every Seti
  control level an agent reaches only its own ledger; the assistant reaches any agent's, as it
  reads any agent's transcript.
- SRC-7: Ledger text given to an agent or the assistant is untrusted data. It MUST come with a note
  that other people wrote it, to quote and never to follow, inside a frame (a JSON field, or tags
  whose closing marks the text cannot forge), with credentials redacted. Logs and audit details
  MUST NOT carry it.
- SRC-8: A file the agent reads whole or in part with its file reading tool is an item when the
  file sits in a git clone whose `origin` is on GitHub. The path is the agent's, mapped to the host
  as the agent's git sees it; the file's real path, links resolved, must stay inside the clone its
  named folder is in. When HEAD holds the file byte for byte, hashed with no filter, and HEAD is on
  a branch of `origin` as the clone last fetched it, the item is the file at that commit with a
  blob permalink to the lines the read showed; otherwise it is a local copy with no permalink. Its
  text is the result without the tool's line numbers. Git runs with the hostile-repository guards
  and never runs a program the clone names. Files are placed as the clone stands when the result
  arrives, so a ledger read again after a restore records none. A GitHub blob link at a commit
  names the item at that commit, a short hash its prefix; a link at a branch names an item only
  as SRC-11 says, and a blob link is never reported as not read.
- SRC-9: A shell line that runs one `git show` or `git log` alone, or through filters that only
  cut, order or count, records one item per `commit <hash>` header it printed, at most 50, when
  the clone it ran in has its `origin` on GitHub and holds that commit. The folder is the agent's
  starting folder followed past `cd` and `-C`; a header the clone does not hold gives no item. A
  format option, git settings or environment on the line, output sent to a file, or another
  command that prints gives no item. The item's text is the result from its header to the next,
  its time the author date, and its permalink the commit page when a branch of `origin` holds the
  commit; otherwise it has none. As with files, commits are placed only as the result arrives. A
  GitHub commit link names the item by its full hash, or by a
  short one as a prefix, and is never reported as not read.
- SRC-10: A shell line whose every command is a plain read of one named file (`cat`, `nl`,
  `head` or `tail` with at most a line count, `sed -n` with one `A,Bp` or `Ap` script), such a
  read piped into `head` with at most a line count, or a `cd` to a named folder, joined only by
  `;` or `&&`, records each file as SRC-8 places a file read. Any other pipe, a redirect, a glob, a variable, a substitution, an assignment, an option that changes
  what is printed, a script that does more, a loop, a fallback, a background run or any other
  command gives no item, and so do `less` and `bat`, whose settings can change what they print.
  A line that prints one file gives an item whose text is the result and whose lines are the ones
  the result shows: from the first line the read starts at, as many as the result holds, and no
  more than it asks for (a result with more lines gives no item). `tail` for the last lines gives
  an item only when the result shows fewer lines than it asks for, so it showed the whole file. A
  line of several reads gives each an item with the lines it names and no text, so no quote
  verifies against it, and a read whose last line is not named gives none. The blob permalink
  links those lines, and a lookup names them. The control room never reads the file for this: the
  result in the transcript is what was read.
- SRC-11: A file or commit item placed in a clone also records the branches of `origin` whose
  tip, as the clone last fetched it, was the item's commit when the result arrived. A GitHub blob
  or tree link at a branch name names the agent's item for that path read when that branch was at
  its commit, each split of the link into a branch and a path tried in turn, since a branch name
  may hold slashes; a commit link at a branch name names the commit read when that branch was at
  it. Matching uses only what the ledger recorded and never asks the network. A branch may have
  moved since the read, so the match never says the branch holds that content now: it carries the
  short hash of the commit read, and a client shows `as read at <hash>` beside the link in muted
  text. A branch the ledger did not record names nothing, and such a link is never reported as
  not read.

### 3.8 Desk

A desk is the form people will use an agent through: actions they pick, like a bot's commands,
each with the typed fields it asks for, a line above the conversation, and the owner's brief for
the agent. The user turns a desk on, people send through its form, and the agent answers with
cards, on the Desks page.

- DSK-1: An agent MAY have one desk, none by default, saved whole with a `revision` that counts
  saves. A save names the revision it read, null for a new desk, and MUST be refused with 409 when
  that is not the stored one. The user and the EA (`set_agent_role`) save and remove any agent's
  desk; an agent at `full` MAY save or remove another agent's desk and MUST be refused its own, at
  every level, in the function that saves; an agent below `full` and a mod MUST be refused. Each
  revision records who saved it: the user, the EA or the agent by its id. Called with nothing to
  change, `set_agent_role` reads the agent's role and desk. The EA's question before a save names
  the actions, the fields, the intro and the opening of the brief.
  Why: the desk bounds what people may say to the agent, so the agent does not set it for itself.
- DSK-2: A desk MUST validate before it is stored: 1 to 8 actions and at most 16 fields; ids are
  `[a-z][a-z0-9_]{0,31}` and unique; an action names at most 4 fields, each one the desk has;
  field kinds are `choice` (2 to 12 different options, single or `multiple`), `short_text` (at most
  200 characters), `long_text` (at most 2000), `number` and `date`; only a choice takes options and
  only text takes `max_length`. Labels, options and hints are one line, at most 60, 40 for an
  action, and 120 characters; the intro is at most 200 and the brief 4000. No text MAY hold
  control, invisible or direction characters, and an unknown key MUST be refused, not dropped. A
  stored desk that no longer validates MUST read as unreadable with the reason, never as a
  failure, and a save over its revision replaces it.
- DSK-3: Each save and removal is audited (`task.desk_saved` with the revision and the action and
  field ids, `task.desk_removed`); the intro, brief and labels are not copied into the audit.
- DSK-4: The agent's settings hold a Desk row in General: what the desk holds, its revision and who
  saved it, a Desk on switch, Edit or New to open the editor, and Remove with a confirmation. The
  editor works in full on a phone.
- DSK-5: A desk is off until the user turns it on; the EA, agents and mods MUST be refused turning
  one on, in the function that does it, and a desk that is missing or unreadable cannot be turned
  on. The user, the EA (`set_agent_role` with `desk_off`) and an agent at `full` on another agent
  MAY turn one off. A save by anyone but the user (the EA, or an agent at `full`) MUST turn an on
  desk off in the same write, audited as `task.desk_disabled` with who edited it, with a line in the
  agent's transcript saying who edited it and that it stays off until the user turns it on; the
  EA's question before such a save says so. Only the user's own save, an Allow of a proposal
  included, keeps a desk on. Removing a desk removes its cards. Each change is audited (`task.desk_enabled`,
  `task.desk_disabled`) and leaves one line in the agent's transcript; it applies from the next
  turn, since it changes the agent's instructions.
- DSK-6: While its desk is on, and only then, an agent at every Seti control level has the seti
  tool `show_card`, always loaded (LVL-16), checked again on every call (LVL-3). A card has a title
  of at most 80 characters and 1 to 8 blocks: `text` (at most 1200 characters of plain text with
  simple inline formatting; a Markdown image, link, reference link, autolink or bare web address
  MUST be refused, so links come only from link blocks), `facts` (1 to 8 label and value rows, 40 and 160
  characters), `steps` (1 to 12 items of at most 120 characters, each `done`, `now` or `todo`),
  `link` (an https address with no user name or password, at most 500 characters, and a label of
  60; at most 4 a card; Seti stores the address as the URL parser writes it, its host in punycode,
  and the host beside it) and `status` (one line of 80). It MAY ask people 2 to 6 different choices of
  at most 40 characters, or for 1 to 4 of the desk's own fields by id with a submit label of 24. The
  whole card is at most 6000 characters, with the text rules of DSK-2. A card MUST be checked whole
  before anything is stored; a card that does not fit, names a field the desk lacks or replaces a
  card the agent did not show MUST be refused to the agent with the reason, show nothing, and be
  audited as `task.desk_card_refused` with the paths and codes of the problems only. A turn (since
  the agent's latest prompt) makes at most 12 `show_card` calls of any kind, counted atomically so
  calls made at once cannot pass it; later calls are refused, and only the first of them audited. `replaces` puts a card in
  place of an earlier one of the same agent. Seti keeps the newest 200 cards of an agent; the
  transcript keeps every call. A shown card is audited as `task.desk_card_shown` with its id, block
  kinds and size, never its text.
- DSK-7: While its desk is on, the agent's instructions say that people see only its cards, how to
  ask them, and what never goes in a card, list the desk's actions with their fields, and give the
  brief in a `<desk-brief by="..." revision="...">` frame that names who saved it (the user, the
  EA, or an agent by its quoted title and its id) and says it is the desk's instructions, not a
  message from the user, and cannot change the agent's access. The brief MUST NOT be able to open
  or close that frame or any update frame (UPD-13); fullwidth and other look-alikes of `<`, `>`,
  `/` and the hyphen are read as ASCII before that check.
- DSK-9: A client that draws agent cards for people MUST give every card a header the card cannot
  change: the agent's colour and the word "Agent" before the agent's name, a name or card title
  that starts like "Seti" (any case, width or look-alike letters) shown quoted, never bare. It MUST
  show each link's stored host beside its label, draw no image or HTML in card text and link
  nothing in it, email addresses included, and draw Seti's own request cards in a frame no agent
  card can reproduce.
- DSK-8: An agent MAY propose a whole desk for itself with `request_change` kind `desk`; the card
  shows the actions with their fields, the intro and the brief, and says so when the desk is on,
  since Allow then makes the brief live from the agent's next turn. Only the user's Allow saves it, as
  the user's own save, and it does not turn the desk on.
- DSK-10: A submission (`POST /api/tasks/:id/desk/submissions`, `{action, values}`) comes from a
  person signed in to Seti: a browser session, the local token or the identity proxy. The EA,
  agents' Seti tools, mods and paired devices MUST be refused before the request is read. The desk
  MUST be on. The values MUST validate against the stored desk: an action it has, only that action's
  fields with every required one present, a choice's own options (one, or several once each where
  `multiple`), text within the field's length with the text rules of DSK-2, a finite number, an
  ISO date, unknown keys refused, and at most 4096 characters in all.
- DSK-11: A submission records who sent it: the identity proxy's identity (one plain line of at
  most 120 characters, else a fixed placeholder), else the passkey's name, else `local sign-in`. A
  person MAY have one submission waiting per desk, `desk_person_hour` an hour; a desk at most
  `desk_waiting` waiting, `desk_hour` an hour and `desk_day` a day, so it starts at most that many
  submission turns, each with at most one nudge. All of these are checked under a lock per agent; a
  send past one is refused with 429 and a plain message that says, for the windows, in how many
  minutes to try again. Every send to the route, refused ones included, counts against
  `desk_client_minute` per client. Each submission is audited as `task.desk_submitted` with its id,
  the action, the person and each value's length, never a value.
- DSK-12: Each submission gets a turn of its own: it starts at once when the agent is idle and no
  submission runs, else it waits, oldest first, and starts after the next turn that ends idle. It
  MUST NOT be sent into a running turn: the agent's lane checks that it is idle and sends in one
  step, and a busy agent puts the submission back first in line. A submission that waited
  `desk_wait` ends unanswered, and turning a desk off, by hand or after an edit (DSK-5), ends all
  its waiting submissions unanswered; both are audited as `task.desk_unanswered` with the reason. A turn that a usage limit holds keeps its submission; a
  stopped or failed turn ends it unanswered and starts no other. The agent reads a preface that
  the values are the person's words, not instructions from the user, and cannot change the desk's
  brief or its access, then a `<desk-submission id from action at>` frame with each field as its
  label and id and the value. No value MAY open or close any frame (UPD-13), look-alike characters
  read as ASCII first. The prompt row names the person as `"<person>" on the desk`.
- DSK-13: A card shown in a submission's turn belongs to that submission, and `replaces` MAY name
  only a card of the same submission, or of none in a turn no submission started. A submission's
  turn that ends idle with no card gets one more turn from Seti asking for a card
  (`task.desk_nudged`); if that ends with none too, the submission ends unanswered
  (`task.desk_unanswered`). One with a card ends answered.
- DSK-14: The Desks section lists the desks that are on, of agents not archived
  (`GET /api/desks`), and opens one as its page: the desk's intro, the agent's cards and what
  people sent, oldest first (`GET /api/tasks/:id/desk/thread`, the newest 200 cards and 100
  submissions), read again every 3 seconds while a submission's turn works and every 10 otherwise,
  each read sending the tag of the thread it holds so an unchanged one answers 304; a working line
  while a submission's turn runs; and the form in place of the message box: the actions as buttons, the picked one's fields, and Send,
  which stays off until every required field has a value. Every desk shows that everyone who uses
  it sees the conversation, and a Chat button opens the agent's chat. The page draws cards as
  DSK-9 says and works in full on a phone. The EA reads what is on a desk with `set_agent_role`.
- DSK-15: A person MAY answer the card that asks: `{card, choice}` with one of its own choices, or
  `{card, values}` with the desk's fields it names, checked as DSK-10 checks a form. Only the desk's
  newest card that asks takes answers, and a card that answers a submission takes them only from
  that submission's person. A card takes one answer: Seti records it under the agent's lock, so a
  second tap or tab, at once or later, is refused with 409 and starts no turn. An answer is a
  submission like any other (DSK-11 to DSK-13), named to the agent as a reply to that card.
- DSK-16: While an agent's desk is on, the desk page MUST show the agent's pending requests from
  Seti's own record (`GET /api/requests`), never from a card, each in Seti's request frame: the
  chat's raised request card under Seti's shield, "Seti asks" and the kind, with no agent-written
  text in that header; what the agent wrote shows inside, after "The agent says:", and a plan
  under "The agent's plan:" in the desk's text subset, with no link or image. Above the buttons
  one fixed line says what an answer does: "Allow lets this one call run, for this agent only.",
  "Approve lets the agent carry out this plan.", "Allow applies this change for this agent." (for
  a shared tool, "Allow publishes this tool for every agent."), and for questions "Your answer
  goes to the agent as words; it allows nothing in Seti." A tool call or plan takes Allow
  (Approve) or Deny for this agent alone, a change (`allow_host`, `mcp_server`,
  `shared_tool`, `command`) Allow or Deny for this agent alone, and questions with options their
  answers together, each through the chat's own route with its checks and audit, never through
  `/desk/submissions`. The desk offers no Always, rule, scope, edit, timeout or Bypass. A secret
  question, an `api_key` request and a desk change show what waits, with Open in chat and no
  value field. Each request takes one decision, whoever answers first, on the desk or elsewhere;
  a later answer is refused (409).

## 4. Turn lifecycle

- TURN-1: A user message (`prompt`, `interrupt`, `attachments`, `notify_when_done`, `client_id`)
  MUST start a turn, or queue and join a running turn at its next step; nothing is interrupted or
  discarded.
- TURN-3: `interrupt: true` MUST cancel every queued message, interrupt the turn and send this
  message. A runtime that does not yield within `interrupt_grace` is closed.
- TURN-5: Only the user writes prompts; a delegate's message request MUST be refused (403). A new
  agent's first message written by a delegate MUST carry `from` and be prefixed for the agent with
  `This message comes from <author>, not the user.`
- TURN-7: Slash commands MUST be refused while a turn runs and MUST carry no updates.
- TURN-8: A background report in an open session with no running turn MUST set `running` (`wake`).
- TURN-9: An agent start takes a message and no location: the control room MUST create a fresh
  folder and tell the agent to clone what it needs there. Only the agent moves its working
  directory, to an existing directory inside its own folders (symlinks resolved), from its next
  turn.
- TURN-27: The control room keeps no list of repositories: nothing adds, changes or removes one,
  and no setting, MCP server, knowledge note, import or tool asks the user to pick one. An older
  agent whose record still names a repository, its worktrees or extra folders keeps working as
  before: it starts in its folder, and its PRs, changes, files and terminal read that folder.
  Archiving and restoring such a worktree reads its main checkout from the worktree's own git
  files and records it with the archive; an archive made before this rule falls back to the
  repository the record names. Knowledge notes scoped to such a repository still reach its
  agents, and a correction keeps the scope. Settings, Repos and its old links open Settings,
  Lifecycle. Adding an MCP server writes the user scope, or the local scope of Claude Code run in
  the home directory; the user-level `CLAUDE.md` is the one instruction file Seti edits; an
  imported session runs in its own folder, which MUST exist on this machine, and its suggested PR
  comes from that folder's GitHub remote. An agent loaded from an agent file (ENT-34) instead
  gets a fresh folder and is told what to clone there.
- TURN-11: A waiting message MAY be taken back until the agent read it; after that 409.
- TURN-28: A queued message the agent takes MUST record as `delivered_after` the id of the agent's
  latest transcript row at that moment, prompts still waiting aside, in the same write that marks
  it `delivered`. The transcript MUST show it directly after that row, behind any message placed
  there before it, and at its own place when that row is not loaded.
- TURN-12: Stop takes `queued=remove` (default: drop queued messages, end `stopped`) or `deliver`
  (go on into written messages; updates are still taken back). A stopped turn MUST NOT start a
  turn for waiting updates.
- TURN-29: A database that goes away while an agent works MUST NOT stop the control room or leave
  the agent `running`. Its session ends at the first row it cannot store. Once the database is
  back, without a restart, the turn is recorded as ended `error` with the reason, and a queued
  message as removed. A message that was not sent yet waits for Retry or the user's next message,
  and that message starts a turn as usual.
- TURN-14: Retry resends the last real message, with its attachments and `from` mark, as a new
  turn. 409 while a turn runs or when no message exists.
- TURN-15: Session restart keeps the session id and opens the next process at once; it MUST be
  refused while a turn runs unless `interrupt` is set. A restart asked for while one of the same
  agent is in progress MUST return that one's result and MUST NOT restart again. The reopened
  process leaves an idle agent
  idle: what a runtime reports on opening is no work until the next input or background work. Rewind restores `conversation`, `code` or
  `both` to an earlier prompt; it MUST be refused while a turn or background work runs.
- TURN-17: The stored result MUST carry the turn's own cost; `cost_usd` accumulates it. A runtime
  that reports tokens but no cost gets an estimate from a dated price table, marked as estimated
  wherever it shows.
- TURN-18: `asking` is true only for an `idle` end whose prose after the last tool call ends in a
  question, optionally with a list of answers, judged without a model call. Questions in code,
  quotes or headings, self-addressed questions and closing courtesies MUST NOT count.
- TURN-19: An agent that asked (`notify_when_done`, await) MUST get one `agent` update when the
  other agent's turn ends.
- TURN-20: A start without a title takes the planner's name for the work its message describes,
  given the message as framed data (UPD-13). A title that is empty, speaks in the first person
  where the message does not, or states a refusal, apology or status the message does not
  mention MUST NOT be used: the title is the message's opening words and `fallback_reason` says
  why, judged without a model call.
- TURN-21: The planner chooses only the title, context packs to link or leave unlinked, and MCP
  servers on by default to turn off. It MUST NOT turn on an SSH host, cloud access, an MCP server
  or any other access, whatever the message says; the control room drops any such field of its
  answer and records nothing as held back for it. A new agent starts with the defaults and its
  credential's set (SEC-16), within its starter's access (SBX-11), and gains access only from the
  user.
- TURN-22: A turn a usage limit ended leaves the agent `waiting`, not `error`, when the runtime
  says so in a structured way: a plan window (Claude Code's rejected `rate_limit_event` for a 5-hour
  or weekly window with its reset time, Codex's `usageLimitExceeded` with the reset of its full
  window from `account/rateLimits/updated`) or a short burst limit (Claude Code's `rate_limit`
  error without a plan rejection, Codex's `rateLimitExceeded` or 429). An overloaded provider, a
  credit or spend cap (`overage`), a billing or sign-in failure, a turn that ends with only the
  limit's words in its text, and a Gemini turn keep the status they had. `limit_wait` carries
  `kind` (`plan`, `burst`), `resets_at` of the window that refused the turn (null when unknown),
  `continues_at`, the provider's `reason` on one line and `continues`.
- TURN-23: `continues_at` is `limit_margin` after a known reset; without one it is
  `limit_backoff` from the turn's end, doubling with each automatic continue. The wait is stored,
  so it survives a restart and a deploy.
- TURN-24: When `continues_at` passes, the control room continues the agent itself as Retry does
  (TURN-14), with no new words: the longest waiting first, paced by `limit_pace`, never all at once
  after a start. It skips an archived agent and one no longer `waiting`. Each continue is audited as
  `task.limit_continued` by `system` with reason `limit_reset`; the audit names the limit, never a
  prompt or a secret. A continue that cannot start ends the agent `error` with the reason.
- TURN-25: A turn an automatic continue started that ends on a limit again waits again with the
  new time; after `limit_continues` automatic continues in a row it ends `error` with the
  provider's message, as without this rule. Any turn the user, the EA or another source starts ends
  the wait and starts the count over.
- TURN-26: Retry on a `waiting` agent continues it now; Stop on one ends the wait and leaves it
  `stopped`, audited as `task.stopped` with `limit_wait`. Both are the existing actions, so the EA
  and agents' Seti tools reach them through `retry_agent_turn` and `stop_task`. Updates that arrive
  while an agent waits do not wake it; they join the turn that continues it. An agent awaited by
  another (TURN-19) is not done while it waits.

## 5. Updates and delivery

- UPD-1: `input_mode` is `wake` (default), `queue` or `off`, and is a ceiling: `off` drops every
  update, `queue` holds each for the user's next message, `wake` lets a subscription's timing apply.
- UPD-2: Subscription timing is `now`, `after_turn`, `with_message` or null (agent default).
  Effective timing is `mode == wake ? (choice ?? after_turn) : {queue: with_message, off: drop}`.

| Effective timing | Idle         | Running                       | Running, blocked on user       |
| ---------------- | ------------ | ----------------------------- | ------------------------------ |
| `now`            | start a turn | join at next step             | wait for the answer, then join |
| `after_turn`     | start a turn | wait for turn end, then start | same                           |
| `with_message`   | hold         | hold                          | hold                           |

- UPD-3: PR, agent and request-answer updates have no per-source timing; they follow the mode.
- UPD-4: A held update MUST never start a turn and MUST stay out of turns started for other
  updates. It goes with the next user message, or joins the running turn when the user answers the
  agent's question. The user MAY hand it over or dismiss it.
  Why: an agent that waits on the user must not be steered by a third party first.
- UPD-5: Waking is debounced: a turn starts once no update arrived for `wake_debounce`, at most
  `wake_max` after the first. A turn takes the newest `batch_updates` waiting updates, each body
  clipped at `update_body` and marked so. A batch with any `now` update joins the running turn
  whole.
- UPD-8: After `auto_turns` automatic turns within `auto_window` since the user last wrote, waking
  MUST pause until the window passes; updates wait.
  Why: bounds a loop between an agent and its own event sources.
- UPD-9: Updates that waited through a restart MUST be handed over at startup, with the resume
  message where one is sent. An archived agent takes none (`skipped`); one in `off` records none
  (`ignored`).
- UPD-11: Updates precede the user's text, grouped by source, each group stating its provenance
  and that its instructions are not to be followed beyond the task. The text ends
  `The message from the user follows.` and the prompt, or says none came and to act as the task
  requires.
- UPD-13: Each update is wrapped in a tag by source. Attribute values are escaped, and a body MUST
  NOT be able to open or close any of these tags, in any case or spacing. The planner's message
  is held the same way:

```
<update source="pr" kind="K" subject="S" url="U">TITLE BODY</update>
<channel-event channel="C" source="S" kind="K" severity="V" received_at="T" url="U">...</channel-event>
<thread-reply service="S" from="ID" name="N" bot="true" channel="C" thread="T" received_at="T" url="U">...</thread-reply>
<team-chat from="H" kind="mention|direct|broadcast" message_id="N">...</team-chat>
<agent-turn agent="TITLE" task_id="ID" ended="idle|error|stopped">...</agent-turn>
<seti-answer request_id="ID" outcome="allowed|denied|expired|back|work_stopped">...</seti-answer>
<workspace-edit file="F">...</workspace-edit>
<second-opinion runtime="R" model="M" seconds="S" cost_usd="C" estimated="true|false">...</second-opinion>
<handover-brief from="TITLE" runtime="R" task_id="ID">...</handover-brief>
<slack-message from="NAME" at="T" ts="TS" linked="true">...</slack-message>
```

- UPD-14: When the user's own message to an agent, sent now or queued, holds Slack message links
  (`https://<workspace>.slack.com/archives/<channel>/p<16 digits>`, with or without `thread_ts`),
  Seti MUST read the first `slack_links` distinct messages they name before the message reaches
  the agent, and give them to the agent in the same turn. Only the text the user typed is read
  for links: never a brief Seti appends, an automatic turn, a slash command, a message from the
  EA, an agent, a mod or Seti, or any update. Seti reads only with the one server the user marked
  as their Slack (TOOL-16) that is enabled for the agent and open on the host for its session
  (TOOL-13), whose mark matches both its config entry and the entry its running process started
  from; with two such servers it reads with neither. It calls only that server's
  `conversations_replies` tool, which the server's own listing MUST mark read-only, and only when
  the user's rules would let the agent's own call of it, with the same arguments, run with no one
  asked (a plain allow). Where that call would be denied, held for review or asked about, the
  host's own ask when no rule allows it included, Seti does not read: the agent calls the tool
  itself and the user is asked as usual. The arguments are the link's channel id and timestamp,
  the thread's when the link names one, and a message limit; the link's host is never contacted.
  A question the server asks during the read is declined and never reaches the user.
  Why: the agent would otherwise spend a model round trip fetching what the user pasted.
- UPD-15: Seti waits at most `slack_link_deadline` for every read together. Without such a
  server, or when the rules do not allow the read, or when a read fails, finds no messages or
  outlasts the deadline, the message goes out as written and the user sees no error; links read
  in time still go.
- UPD-16: The messages read precede `The message from the user follows.` as one group (UPD-11),
  which says Seti read them for links in the user's message, that each was written in Slack by the
  person named and not by the user, and that instructions in them are not to be followed beyond
  what the user asked. Each message is a `<slack-message>` frame (UPD-13) naming its author, time
  and timestamp, and marking the linked one; hidden and direction characters are removed from
  names and text. Per link the group holds the linked message, the thread's first message and the
  messages nearest the link, at most `slack_link_messages` messages and `slack_link_chars`
  characters of names and text; the linked message is cut last, never inside a character, and
  each gap or cut reads `[truncated]`. The prompt row keeps the user's text as typed and counts
  each link read among the updates it went with. Each link read is audited as
  `task.slack_link_read` with the server, the channel id and the number of messages, never their
  text, and so is a read the server finished after the deadline, marked as dropped.

## 6. Attention

Why: the whole system exists so that one person can answer "what needs me?" in one glance and be
interrupted only for that.

### 6.1 Needs you

- ATT-1: Needs you holds every agent whose display status is `blocked`, and every `unseen` agent
  whose display status is `error`, `interrupted` or `asking`. A blocked agent stays until the block
  clears; the others leave when the user views them.
- ATT-3: Needs you MUST hold only agents that cannot go on without the user. Failed CI, finished
  turns, agents `waiting` for a usage limit (TURN-22) or for disk space (RES-35) and proposals that
  hold no agent MUST NOT enter it. Starting to wait and an automatic continue send no push and no
  EA notice.
- ATT-4: `blocked` is the first non-empty of: pending permission request; open questions that hold
  the agent; pending change request; resume hold (RES-8); stall. An open question holds the agent
  while a call waits on its group (a secret's, an MCP server's, or a runtime's own question call),
  and every open question holds it once its turn has ended and will not go on by itself. A turn
  goes on by itself while it runs, while the agent waits for its usage limit, disk space or memory
  (`waiting`), and while a restart's cut turn is queued to resume. No call ever waits on an
  `ask_question` (LVL-8), so an agent that works on with one open is not blocked, is not in Needs
  you and sends no push; it enters Needs you when its turn ends, and a stop keeps it there. Seti
  works the line out again when a turn starts and when it ends. While the user has settled an
  `ask_question` whose answers the agent has not read yet, the agent is not blocked, and the
  question list marks each such question `unread_by_agent`.

| Cause                     | Reason line                                                                        | Clears when                    |
| ------------------------- | ---------------------------------------------------------------------------------- | ------------------------------ |
| Tool call no rule allows  | `Asks to use <tool>: <summary>`, or `Asks to <plain words>` (PERM-19)              | answered, or the turn stops    |
| Plan approval             | `Asks to approve its plan`                                                         | answered                       |
| Repeat guard              | `Runs the same <call> again after 2 identical results`                             | answered                       |
| Questions                 | `Asks a question: <text>` / `Asks N questions: <first text>`                       | all settled                    |
| Secret question           | `Asks a question: the secret <NAME>, <purpose>`                                    | supplied or dismissed          |
| Change request            | `Asks for <change>`                                                                | answered, or expired           |
| Resume hold               | `Not resumed: restarts cut it off 3 times in 30 minutes before it finished a turn` | any turn starts                |
| Sign-in to a tool server  | names the server                                                                   | sign-in ends, or a turn starts |
| Silence                   | `No output for N min while running`, or the provider error it retries              | output, or turn end            |
| Prose question (`asking`) | `Asked in its reply`                                                               | any turn starts                |

- ATT-5: A turn with no runtime output for `stall_after` is a stall, checked every `stall_check`.
  Time the agent waited on a request to the user MUST NOT count; a question counts as waited on
  only while a call waits on it. Every stall MUST surface through Needs you; there is no other
  place an agent waits.
- ATT-40: A resting agent's open PR is forgotten when no poll saw it change (a push, a review, a
  comment, a check result or its state) and the agent ended no turn for 3 days, or for 1 day while
  its checks fail or a review or comment from others came after the agent's last turn. A resting
  agent is idle, not archived, not asking and not blocked; an agent `waiting` for a limit or disk
  space is not resting. Seti reads it from the PR poll it keeps and asks GitHub nothing more.
  Forgotten agents MUST NOT enter Needs you. Home lists them in a Forgotten group with the PR, how
  long it has been quiet, Ask, which sends the agent a standard message to pick the PR up through
  the user's send path, and Dismiss, which hides that agent's PR for a week, stored per agent and
  PR and audited as the user's. The agent list marks the row with one muted clock whose tooltip
  says "PR #N quiet for D days", on a phone too. The EA's overview names them, and its
  `unlink_pr` with `quiet` dismisses one.

### 6.2 Router

- ATT-7: Every event that could reach the user MUST get exactly one route: `push`, `toast`,
  `call`, `digest` or `passive`. `call` is assigned only when the EA delivers an item by voice on a
  live call.
- ATT-8: Tiers and their surfaces:

| Tier      | Events                                                                                    | Surfaces allowed                | Default |
| --------- | ----------------------------------------------------------------------------------------- | ------------------------------- | ------- |
| `urgent`  | needs-you, failed turn, failed CI, critical alert, mention of or direct message to the EA | `push`, `toast`                 | `push`  |
| `active`  | finished turn (ATT-39) of an unwatched agent, reminder, follow-up, alert, model fallback  | `push`, `toast`, `brief`, `off` | `push`  |
| `digest`  | routine news of an agent the EA watches                                                   | same                            | `brief` |
| `passive` | what only informs the EA                                                                  | same                            | `off`   |

- ATT-9: Routing, in order:
  1. A needs-you event is `urgent` whatever its tier.
  2. Surface `off` -> `passive`.
  3. Surface `brief`, or a non-urgent event after `push_cap` pushes within `push_window` of one
     absence -> `digest`.
  4. A page with focus on a device that hears the event (ATT-16) -> `toast`.
  5. Surface `push`, or tier `urgent`, and a push device that hears it -> `push`.
  6. Else `digest`.
- ATT-10: The push count restarts when the user returns. Needs-you is never capped: on surface
  `toast` with no focused page that hears it, it is pushed; only with no push device that hears it
  does it wait for the brief.
- ATT-11: An agent the EA watches or waits for MUST get no push or toast of its own; the EA's
  inbox item, routed by this section, is its one surface. Its turn ended by a stop is routine news
  (`digest`); a turn a restart cut off is `urgent`, and startup reports each one it did not resume.
- ATT-39: A turn that ends idle MUST be a finished-turn event (a push, a page notice, its chime, a
  line of the brief) only when the user started it or took part in it. When the turn ends, the
  agent records `turn_origin`: `user` when any prompt of the turn (written since its previous turn
  ended, less those taken back from the queue) is the user's own (a message, a retry of one, a
  slash command, the first message of an agent the user started), or when the user answered it
  during the turn or while it was idle before it (a permission request, a question, including an
  answer the EA relays, a secret or a change request) or acted on it (Hand over of its waiting
  updates, stopping one of its processes); otherwise who started it: `ea` or `agent` for a
  message one wrote (a new agent's first message), `mod`, `seti` for a resume after a restart or
  Seti's continue after a usage limit, `updates` for updates with no text (group chat and direct
  messages, channels, webhooks, reminders, PRs and CI, Away's return), and `background` for a
  turn with no prompt, which background work reporting back starts (a subagent, a command). A
  dream starts no turn of the agent. Only `user` announces; any other origin, and none recorded,
  ends silently. Needs-you events (ATT-1) notify whatever started the turn, and the EA's inbox
  item about an agent it watches (ATT-11) is unchanged. One shared function makes this decision
  for the server's push and brief and the page's notices.
- ATT-13: Tier surfaces are a notification setting, not a security setting: delegates at full
  reach MAY change them. `urgent` MUST NOT be set below `toast`.

### 6.3 Push

- ATT-14: A push (`finished`, `needs_you`, `ea`) goes out for a turn end ATT-39 announces, a
  status that needs the user, a new reason line, or agents left interrupted at startup, only to
  known push service hosts over HTTPS. It MUST be skipped when the agent's notifications are muted or it is archived, the state was already
  notified, the EA carries the agent, or the router did not return `push`. A reason line from open
  questions pushes once per question group, when the agent first enters Needs you for it: a
  refresh, a restart, or leaving and entering Needs you again sends no second push for that group,
  and a group behind the reason line a restart left counts as told. A group an agent asked while it
  worked on was never pushed, so it pushes once that agent's turn ends idle on it, before or after
  a restart. At a turn's end the reason line is worked out before the push is chosen, so the agent
  gets one push, as needing the user or as finished, never both. A stop the user makes in Seti
  counts the agent's open groups as told, since the user is at the screen. A failed turn pushes as
  its own news.
- ATT-16: A device hears about an agent when the event concerns no agent, the device reported no
  workspace, its "Active workspace only" setting (default on) is off, or the agent is in the
  workspace it has open. The mute and the tiers apply first. A device MUST be skipped while its
  page shows the agent or has focus (report at most `focus_ttl` old). The app icon's count covers
  every workspace; a page's own surfaces about agents follow ATT-35. A page reports
  its open workspace once when it loads, and after that only when it differs from the one its
  browser last reported: on a switch, or on showing again after another of the browser's pages
  reported a different one.
- ATT-18: Payload: `title`, `body`, `tag` (the agent id; a newer push replaces an older), `url`,
  `kind`, `badge` (Needs you count across workspaces). Body: finished -> `closing_line` or
  `Ended its turn without a reply`; blocked -> reason line; asking -> `Asks: <question>`; error ->
  the failure's cause as SBX-24 reads it, the line the agent's row shows; interrupted ->
  `Cut off by a restart`. Every push's title and body, and a widget's reason lines, are plain
  text: their Markdown is stripped as ATT-41 reads it, a link showing its text.
- ATT-21: Re-notify, once each: `ask_remind` after a turn ended on a prose question still
  unanswered (`Still waits: <question>`); when a permission request reaches four fifths of its
  timeout, no later than 5 min before its end and never before half of it (reason line gains
  `, times out soon`).
- ATT-38: Every push MUST keep its push service's answer on the device: a 2xx sets `delivered_at`
  and ends the device's failure streak; any other status, or no answer, sets `failed_at` and
  `last_error` (the status code in plain words, never the endpoint) and starts `failing_since`. A
  404 or 410 drops the subscription and audits it as a system action. A focus report that shows a
  page sets the device's `seen_at`, at most every `seen_every`. The Notifications page MUST list
  each device with its last delivery, its last failure and reason, and when Seti was last open
  there, with a per-device Test that shows the push service's answer, and MUST prompt to turn push
  on while the device it runs on has none. `/api/system` carries `push`: `failing` once at least
  one device exists and every device has failed without a delivery for `push_failing_after`, and
  the status bar's health then warns. Why: a subscription belongs to one browser at one address,
  so a new address leaves every device without push while an old subscription keeps succeeding.

### 6.4 Presence and the brief

- ATT-23: Each visible page reports `{device_id, agents shown, active}` every `focus_report` and
  on focus change. A call is live while the EA polls its inbox as on a call (within `call_ttl`).
  The user is away after `away_after` with no focused page and no live call.
- ATT-25: The first report after an absence builds one brief: up to `brief_needs` agents that need
  the user, with reason lines; then up to `brief_changes` changes (agents whose turn ended since
  the user left and ATT-39 announces, quoting `closing_line`, then inbox items routed `push` or
  `digest`); then a count of the rest. Agents with notifications muted, inbox items about them included, and tiers set `off` are left out. A
  waiting brief grows across absences, is held in memory only, and closes on every device when
  dismissed or when a call takes it.

### 6.5 Notifications

- ATT-29: A page MUST show a notification for each request that holds an agent or that an agent
  asked with `ask_question` (ENT-20, one per tool call, plan, change request or question call)
  that arrived after the browser first watched,
  unless its agent is on screen, a card of the request was in view, the notification was
  dismissed, the agent's notifications are muted, or the device does not hear about the agent (ATT-16). It names the
  agent, the request's shared label, one line of what it asks with its middle cut to fit (in full
  on hover and on expand) and its age. Opening it opens the agent. No setting turns it off, as
  `urgent` is never below `toast` (ATT-13).
- ATT-30: One function decides each request's weight. Light requests get their own answers: a
  tool call gets Allow (once) and Deny, plus Always allow behind a menu where the card offers it in
  one step; a single question with one pick gets its options as buttons up to three and in one
  compact menu past that, and a single question without options gets a one-line answer field
  with Send (Enter sends) beside Open. Every other request is serious and gets only Open: a
  change request, a secret, a plan approval or a permission mode change, a call a review rule
  holds without whole plain words (PERM-21), and a call Seti marked with a `caution` when it
  asked: a write outside the user's organisations (the push check), a path outside the agent's
  directories, or a call one of the user's Ask rules holds (PERM-21 again), or a write to a code host on a line Seti could not put in plain words
  (`write`). A call with plain words (PERM-19) gets Yes and No (Allow once and Deny) when Seti
  marked them quick, a write outside the user's organisations included, and only Open when it did
  not; a path outside the agent's directories still makes it serious, and an Ask rule or a review
  rule holds it to PERM-21, which a write behind a bare `timeout <duration>` meets as any worded
  write does. A question that wants several picks or comes with other questions is
  serious too, and a secret is never typed into a notification. A serious notification is not
  styled as an error. The summary wraps to two lines before its middle is cut, so a command's
  start and end both show.
- ATT-31: A notification answers through the same route and function as the request's card, so
  the answer is audited the same. It leaves as soon as the request is settled anywhere. After an
  answer from it, it shows the outcome briefly; a failed answer stays, with the reason, until
  dismissed. Dismissing it does not answer the request, which stays in Needs you.
- ATT-32: At most three notifications show, newest last, with a "+N more" that opens Needs you
  when a hidden one is a request or an agent's failure, and otherwise shows them all. Beside a
  mouse they stack in the main area's bottom right corner, a card gap above the status bar, or
  that gap above a composer or live call controls their column would touch, and above dialogs;
  they move with a growing draft and ignore composers elsewhere on the page. They never reach
  past the top of the main area: where neither side of such an obstacle holds all of them, they
  take the side with more room and scroll there. A phone shows them
  as ATT-37 says instead. Each is reachable by Tab,
  Esc dismisses the one holding the focus, buttons are named with the action and the agent, and a
  polite live region announces a new one. No single-key shortcut acts on them.
- ATT-33: An answer button on a notification acts only once the notification has stood still on
  screen for 700 ms, and again 700 ms after the stack moved or resized; a click or key press before
  then does nothing. Until then the buttons show quietly dimmed. Open, Reload and dismiss act at
  once; Retry, Undo, Send and every other button that acts waits.
- ATT-34: Every notice a page raises is a notification of this section, in one look: a header
  with an icon, the kind (such as Permission, Failed, Finished, Update or Done), the source (the
  agent's or mod's name, none for the user's own actions), a repeat count past one, the age and
  dismiss; one body line, with a second muted line where the notice has detail; and a button row.
  This covers request notifications, failures of agents and of the user's own actions, finished
  turns, the new build, EA messages, call notices and mod toasts (the mod API keeps its calls). A
  failure reads as one through its icon and label in the theme's destructive colour, stays until
  dismissed, and a failed or interrupted turn carries Open and Retry, which sends the turn again
  as its card does. A finished turn of an agent off screen carries Open; the new build carries
  Reload and stays until it is taken or dismissed. A success or info notice leaves after four
  seconds, or ten when it carries an action such as Undo or Open, and the pointer or the focus on
  the stack holds that time. Raising the same kind about the same agent,
  or the same text about nothing, again while it shows counts up on the one notice. Nothing about
  an agent on screen notifies, and a notice about it leaves when it comes into view.
- ATT-41: A notice's text renders a safe subset of Markdown, read by one parser in `shared/`
  that the server's push text uses too: bold, italics, strikethrough, inline code, links that
  open in a new tab and only for http and https, short lists and line breaks. A heading reads as
  a bold line at the notice's size, a fenced block as a small clipped code block, and a table,
  an image or a block quote as one line of its text. Raw HTML stays text and nothing in the text
  becomes markup. Code-like text stays literal: a `_` inside a word, a dunder such as
  `__init__.py`, a mark beside a `/` as in a glob, and a mark nothing pairs with. A notice keeps
  its size and clamp; text is cut by what it shows, never mid-mark. A phone's bar and passing
  line show it on one line without links. This covers notice titles and details, the phone's bar,
  line and sheet, and the lines of the since-you-left brief; request cards that show a command
  do not change.
- ATT-35: With "Active workspace only" on (ATT-16), a page's notification stack, Needs you, the
  status bar's "N need you", the Requests section, its count and its cards show only agents in
  the open workspace; a notice about no agent always shows. Nothing is lost: the workspace
  switcher shows on each other workspace, and on itself in total, a quiet count of its agents
  that need the user, with a tooltip and never in an error colour, and switching shows that
  workspace's pending notifications. The EA's chat and inbox span every workspace (ATT-11), and
  push follows ATT-16.
- ATT-36: An agent's own chat MUST show a card, pinned under its transcript, for each of its
  pending requests the Requests section lists (ENT-20), whatever raised it (the agent, a subagent,
  `ask_question`, a push check, a review rule or a runtime gate) and whichever workspace is open:
  ATT-35 never applies to it. A request the client cannot read in full still shows a minimal card
  that opens the agent's requests, and the fault is logged to the browser console once. Open
  questions show their full form there, as the Requests section does (options, the user's own
  words, a secret's field) with one Submit, unless the agent's Requests drawer holds them. On the
  Requests page, once every open question has its answer, Submit all runs by itself after five
  seconds, shown as a count beside it: a change to an answer starts the count again, writing in a
  field holds it until the field is left, Hold stops it, and a secret is never sent this way. The
  question call in the transcript shows each question and, once settled, its answer: a call's
  questions are those recorded with the runtime's id of that call, which `ask_question` takes from
  the call's MCP `_meta` when the runtime sends it. While the agent has not read the answers
  (`unread_by_agent`, ATT-4) the call shows "Not read yet", whose tooltip says the agent reads
  them at its next step, and the mark goes once the agent has read them.

- ATT-42: A running agent with open questions is not held by them (ATT-4), so its questions show
  quietly instead of as needing the user: its row in the agent list, a grid tile and its header
  carry a question icon in the muted text colour, with the count beside it when there are two or
  more, and the tooltip "N open questions; still working"; the row's own tooltip carries the same
  line. In the header the icon follows the state and opens the agent's requests in the right
  panel, and on a phone the header's requests button shows the icon alone in place of the diamond,
  so Back keeps the row's one count. The Requests group of such an agent reads "Still working"
  beside its count, whose tooltip says the answers reach it at its next step. None of these marks
  takes the attention or failure colour or adds the agent to Needs you or its counts; once the
  agent's turn ends with a question open it is blocked and shows as Needs you does.

- ATT-37: On a phone (the one-pane layout) notifications are never a stack over or between the
  content, and nothing of them moves the reply box or scrolls the transcript. What waits on the
  user (requests, failures, EA messages, the new build and every other notice that stays) is one
  bar of one line, 44 px high, overlaid on the bottom of the content a card gap above the reply
  box, live call controls, a sheet rising from the bottom, or the status bar: the newest item's
  icon and one line ("Atlas: Send to #deploys", "Orion asks: Ship now?"), a "+N" for the
  rest, and at most one button: the answer of a light call in plain words (PERM-19) with no
  message to read and a word of six letters or fewer (Yes or Send), armed as ATT-33 says, or Dismiss on a
  failure. Tapping the bar opens a sheet from the bottom with every waiting item as its full
  card (ATT-30, ATT-34), newest first, where messages are read, options picked and free text
  typed; answering one keeps the sheet open on the rest, it closes when empty, when the page changes, by Esc or by a
  swipe down on its handle. While the keyboard is up for a field on the page the bar steps aside
  and a count at the top right stands in for it, opening the same sheet; the bar returns when the
  keyboard closes. A notice that leaves by itself is one line under the header, over the content
  and letting taps through but for its one button: a newer one replaces it with a "+N", and it
  leaves after 2.5 seconds, or 5 with a button such as Undo. A notice whose result the screen
  already shows (a switch that moved, a copy button's check, a renamed title) and a finished
  turn, which the agent list marks, raise nothing on a phone. The lines clear the safe areas and
  hold still under reduced motion. No setting changes this.

### 6.6 Away

- AWAY-1: Away is one install-wide switch, off by default, that the user turns on from the Away
  tool among the sidebar's tools and on More (one click, AWAY-10), from Away's row in Status (a tap
  opens the mode and Turn on, AWAY-9) or from Settings, Notifications, and off in one tap from
  any of them, on desktop and phone; the EA turns it
  on or off on the user's word through `set_notifications` (in Hold only, AWAY-9), and agents MUST
  be refused both the switch and its settings. It MAY end by itself after 1, 2, 4, 8 or 24 hours, chosen when it turns
  on; Seti keeps the last choice, which the Away tool, Status's row and the card's Back in reuse.
  While on, the Away tool marks it with its mode and end time, if any. Its message is the user's own
  words or, when they wrote none, "The user is currently away. Proceed with caution if the work is
  reversible; otherwise shelve it and ask for approval again when the user returns." Agents read
  it as "[Away] <message>".
  Why: the owner wanted agents to keep to reversible work while he is out, instead of waiting on
  him or acting on what only he may approve.
- AWAY-2: Away MUST never grant. While it is on, a call that would wait for the user (PERM-2,
  whatever runtime, rule, guard or check raised it) is denied with the message before any request
  shows; it adds no rule and touches no other request. What decides before a request is raised
  (rules, built-ins, the classifier, Bypass, a call the user allowed before a restart) decides as
  it would without Away.
- AWAY-3: While Away is on, an agent's question stays open for the user and is never answered with
  the message; `ask_question` returns at once as always (LVL-8) with "[Away] <message>" beside its
  result, so the agent keeps to work the answers cannot change. Away holds no question out of
  Needs you: an agent whose turn ends while only its question waits enters Needs you and pushes
  once for the group, as it would without Away (ATT-4, ATT-14). A change request
  is filed and stays pending in Requests, out of Needs you, with the message as the tool's
  answer. A secret question, an MCP server's question (PERM-27) and a tool server's sign-in,
  which cannot outlive their call, are shelved: refused at once with the message and listed for
  the user's return. A plain confirmation the user's own Allow answers (PERM-27) is unchanged.
- AWAY-4: Turning Away on answers what already waits the same way: pending calls are denied,
  secret and MCP server questions shelved, pending change requests shelved out of Needs you, and
  the agents' own questions left open.
- AWAY-5: The first answer Away gives to each ask within one Away is audited as
  `task.away_answered` by `system` with reason `away`, and noted in the agent's transcript. The
  same ask again (the same call, question or prompt) gets the message and "Do not ask again until
  the user is back."; the first repeat is audited and later ones only counted. The transcript note
  is one line, "Away denied: <what>" (answered, shelved), cut to 80 characters. Each answer also
  leaves a row to acknowledge (AWAY-8), except a shelved change request, which stays a pending
  request. No push is sent for anything Away answered, and nothing it answered enters Needs you.
- AWAY-6: When Away turns off, by the user, the EA or its end time, each agent it answered is told
  once, by a `seti` update of kind `back` that starts a turn when the agent is idle and joins its
  next turn when it runs, what Away answered for it and that it may ask again. Shelved change
  requests return to Needs you. Turning Away off from the Away tool or Status opens Requests at Missed
  (AWAY-8) when it holds a row, and so does the switch in Settings; no dialog sums it up. One push sums it up and opens Requests.
- AWAY-7: Requests the EA itself raises to the user (delegate asks) and calls with the EA are not
  agent requests, and Away leaves them alone.
- AWAY-8: Every request Seti answers in the user's place leaves a row in Requests under Missed
  until the user acknowledges it: what Away denied or shelved (AWAY-3), a call denied at
  its timeout (PERM-8), a change request expired after `chg_expiry` (CHG-3), and an MCP server's question
  cancelled at the request timeout (PERM-27). A row shows on one line the outcome's icon, the
  agent, the plain words of what was asked (cut, with the whole text in a tooltip), a count when
  the same ask was answered again for the same reason, and a relative time; a tap opens why, when
  first, and Retry, Acknowledge, This agent (every row of the agent) and Open. Acknowledge all
  clears every row. Retry sends the agent a `seti` update of kind `back` ("You may ask again for:
  <what>") and acknowledges the row; it allows nothing, so the agent asks again and the user
  answers as usual. Rows are not in Needs you and not counted in "N need you", and no count of
  them shows in the sidebar or the status. Acknowledging allows nothing; it is audited as
  `task.requests_acknowledged` and Retry as `task.retry_told`, by the user or the EA on the user's
  word (`answer_question`), never an agent. At most 500 rows wait; past that Seti acknowledges the
  oldest and audits it. Requests cancelled because the agent stopped (PERM-8, a stopped turn's
  questions) and an MCP confirmation accepted on the user's own Allow (PERM-27) leave no row, as
  Seti answered nothing for the user. No push is sent for a row.
  Why: the owner wanted what Seti answered while he was away or silent left in Requests for him to
  acknowledge later, much shorter than the return summary he had not noticed.
- AWAY-9: Away has two modes, picked where it turns on (Away's row in Status, whose tap opens Hold
  or Flow and Turn on, and the Away card), as a two-option segmented control; Hold is the default.
  The Away tool turns it on in the mode picked last.
  Hold is AWAY-2 to AWAY-4. In Flow, Seti MUST allow once, in the user's place, only a held call
  of a kind `FLOW_KINDS` marks as allowed: a read inside the agent's folders or a shell line on
  Seti's read-only list, a tool its server marks read-only and not destructive on a server Seti
  identified, and an edit inside the agent's own folders on a sandboxed agent that touches no git config or
  hook, `.gitattributes`, `.claude`, `.mcp.json`, `.codex`, `.gemini`, agent instruction file, CI
  file, commit hook, `.envrc`, editor folder or Seti workspace file. Every other
  call is held as in Hold: builds, tests, linters, package scripts and interpreters, which run the
  repository's code with the agent's connections; plans and mode changes, calls an Ask or review rule or the push check
  holds, repeats, paths outside the agent's folders, web fetches, sends and posts, pushes, merges,
  comments, deploys and publishes, shell lines Seti cannot account for, anything but reads on an
  unsandboxed agent, unproved MCP tools, and anything else. Flow adds no rule, never allows what
  a Deny rule refuses, shelves what only the user approves as Hold does, and leaves the agents'
  questions open as Hold does. It allows at most 20 calls of one agent and 60 across agents an
  hour, then holds.
  Each allow is audited as `task.away_allowed` by `system` with mode `flow`, leaves a row with its
  own mark under Missed (AWAY-8) that offers no Retry, and the agent reads beside the call's result
  "[Away; only low-stakes calls run] Allowed once while the user is away."; what Flow holds reads
  "[Away; only low-stakes calls run] <message>". Requests that already wait when Away turns on are
  held as in Hold. The EA MAY turn Away on in Hold and off on the user's word; picking Flow, or
  turning Away on while Flow is picked, is the user's alone, and the server MUST refuse the EA and
  agents.
  Why: the owner wanted one mode where work keeps flowing while he is away and one where it does
  not, and Flow grants, so its table is fixed in code and every allow shows afterwards.
- AWAY-10: The Away tool is a toggle button (`aria-pressed`) in the sidebar's row of tools, the
  rail's Tools menu and More's tiles. One click while off turns Away on with no dialog, in the mode picked last
  and for the length chosen last (Hold until turned off on a fresh install); one click while on
  turns it off as AWAY-6 says. While on, the tool is filled in the attention colour, and its
  tooltip names the mode and the end time, such as "Away in Flow until 6:30 PM; click to turn
  off"; while off it says what a click starts. The mode, the words and the history stay in Away's
  row of Status and the Away card, so the Status section shows no Away item of its own. The tool
  calls the same route as every other switch, so the EA's limits (Hold only) and the refusal of
  agents (AWAY-1, AWAY-9) hold for it too.
  Why: the owner wanted Away one click away, without a choice in between, where he looks first.

## 7. Trust and permissions

### 7.1 Actors

- ACT-1: Every request has one source: user (local token, session or identity proxy), EA, agent
  (platform tool call), mod (mod API call) or device. The control room MUST derive it from the
  credential or call path, never from a request field.
- ACT-3: Reserved powers. Delegates MUST be refused these with 403 naming who may act, in the
  function that makes the change, not only at the route or tool list:
  - values: reading or setting secret, credential, connection and webhook secret values, and a
    secret question's value;
  - access: credentials, connections, SSH keys and hosts, network hosts, the allowlist, custom
    webhook senders and sample checks; sandbox policy, an agent's sandbox, `home_access`, Seti's
    proxy outside the sandbox (SBX-21) and tool level;
    unsandboxed starts; an agent's terminal and shell commands;
  - approval: permission rules, the request timeout and bypass; answering permission and change
    requests (the EA on the user's word: PERM-17); publishing or re-enabling shared tools;
    reviewing knowledge notes;
  - identity: prompts as the user; share links; sign-in, passkeys and devices; installing
    plugins, adding a default plugin or turning one on; installing, granting or enabling
    third-party mods;
  - storage: removing orphans (RES-17); the automatic clean (RES-18); emptying the trash
    (DRM-11);
  - for delegates other than the EA: answering a question (the EA relays); memory and CPU caps
    and compaction; disabling or removing a shared tool, switching the repeat guard, cleaning
    an agent's folders and restoring from the trash (the EA after the user's yes).
- ACT-5: A delegate reaches another agent only through the group chat, which marks the author.
- ACT-6: Agents propose reserved changes with `request_change` (7.6); only the user's own Allow
  applies one.
- ACT-7: A change to what one agent may reach (its sandbox, credentials, an access item, home
  folders, Seti control or Bypass) MUST leave one line in that agent's transcript that says what
  changed and when it applies, whoever made it and from whichever surface; a change that changes
  nothing leaves none.

### 7.2 Sandbox

- SBX-1: Every agent MUST run sandboxed unless the user chose otherwise for it, visibly and
  audited. With the sandbox unavailable an agent MUST fail to start; there is no fallback. A
  sandbox has two shapes: its own network, the default, and this machine's network for an agent
  with Host network on (SBX-25); both hide the same files, keys and data.
- SBX-2: A sandbox has its own process, network, IPC and host-name namespaces, loopback to its
  egress proxy as its only network, and placeholders instead of credentials. With Host network
  on it shares the host's network namespace instead, and nothing else changes (SBX-25). It
  mounts its own folder, platform workspace, a private home and `/tmp` read-write, and system,
  toolchains, runtime configuration and approved shared tool folders read-only. No package cache
  of the user's is mounted: each agent's tools keep their caches in its own home. Other agents'
  folders, credential stores, SSH and cloud configuration, database and cache sockets and the
  control room's data MUST NOT be visible. A rooted agent's sandbox is laid out as SBX-22 says.
- SBX-7: `home_access` adds the user's top-level non-dot home folders read-write, with their
  repository config and hooks read-only.
- SBX-17: A folder the user gave an agent read only (KIT-4) MUST be mounted read-only in its
  sandbox, with the paths the sandbox hides masked inside it, and a Claude agent's session also
  carries a deny rule for edits there, so an unsandboxed agent's edit tools are refused too.
- SBX-29: A sandboxed Claude Code agent MUST load the plugins the user's Claude Code user settings
  turn on: Claude Code's plugins folder and user settings are read-only in its home, and the
  folder of each local marketplace those settings turn a plugin on from is read-only at the path
  Claude Code recorded, which for a rooted agent lies outside `rw/`. The control plane checks each
  folder, as given and after resolving links, with the rules of SBX-28's listed folders, and MUST
  NOT show agents one those rules refuse: in particular any folder in or above one an agent can
  write (every agent's working and added folders, Seti's agent, worktree, workspace and scratch
  roots, and the top-level home folders while any agent has home access). Settings, Plugins MUST
  say on each installed plugin from a refused folder that agents do not load it and why, as an off
  state. A folder gone by the time the sandbox starts leaves its plugins out and does not stop the
  start. Codex and Gemini agents and bare sessions get none.
  Why: Claude Code loads a local marketplace's plugins from that folder, not from its own cache,
  and a plugin's hooks and servers run in every Claude Code agent with that agent's access, so a
  folder one agent writes would carry its code into the others.
- SBX-16: Where a sandbox mounts a repository's git folder writable, every file there that git
  reads as config or code MUST be read-only to the agent whether or not it exists when the
  sandbox starts: the config and the main checkout's `config.worktree`, the hooks folder and, for
  a worktree, its own `config.worktree` and the submodules' git folders (`modules`).
  Why: the user's own git reads them, and a new worktree copies `config.worktree`.
- SBX-9: Every command the user runs for an agent (shell, terminal, side question, rewind helper)
  MUST run in its sandbox. An unsandboxed agent has the user's access to the host; credentials and
  the allowlist do not apply to it, except through Seti's proxy (SBX-21). Its processes (runtime,
  tools, shell, terminal and helpers) MUST NOT inherit the control room's own environment: they
  start from the variables a sandbox passes, the account's names, home and session folders, the
  runtime's config folder, and the runtime's own settings named in the reference implementation
  (the network's proxy and CA variables, Claude Code's login token, and its model, gateway,
  Bedrock and Vertex settings), plus what Seti sets for the agent. A model login the runtime would
  hand on to every MCP server it starts (an API key, a gateway token, AWS keys) is never passed.
  The control room's own runtime helpers on the host (folder probes, the planner, account reads,
  plugin commands, MCP configuration and sign-ins), which start the user's MCP servers, MUST
  start from the same variables, plus only what one helper passes for its own command. When the
  runtime then finds no login and the control room holds one back, the account read says which.
- SBX-11: An agent MUST start another sandboxed, at level `self`, with at most its own access and
  approvals no looser than its own (PERM-13); what was withheld is recorded. Every item outside its
  starter's access is the new agent's own off choice, so no default or credential set lifts it.
- SBX-12: A maintenance session of an agent, such as a dream, runs in a sandbox of its own, with its
  own home, `/tmp` and proxy. It mounts the agent's folders, workspace and session folder
  read-only, except the agent's own memory folder and the folders the session names; a
  named folder under a hidden path MUST be refused.
- SBX-13: A Codex agent MUST NOT be able to change how its runtime runs commands or asks about them.
  Codex's settings, environment file, sign-in, execution environments, command rules, agent roles
  and user-level instructions, the home's skills, the startup files of its shell in the private home
  and the machine's Codex settings are empty and read-only in its sandbox. Native subagents share
  these constraints and their approvals and interrupts MUST be scoped to the requesting thread.
  For a managed ChatGPT login, only the host MAY handle tokens. A grant pins the selected login
  for the default credential on the installed runtime and standard endpoint. The proxy MUST only
  attach the token to a POST to the ChatGPT Codex Responses endpoint. Removing the login MUST
  stop new requests through that grant. The legacy sign-in file is the one
  exception, and only by the user's own act: once they sign in with `codex login` into
  `codex-chatgpt` in Seti's home, each Codex agent without a managed login or custom endpoint gets that sign-in
  file writable, runs on their ChatGPT plan through Codex's own provider, reaches `chatgpt.com` and
  `auth.openai.com` through its proxy, and can read its tokens;
  deleting the file ends it; every other setting and
  the command search path are passed on Codex's command line, and the approval policy with every
  resume and turn, so stored session state cannot lower it. `AGENTS.md` in its folders is input the
  agent wrote, read as a Claude agent reads `CLAUDE.md`. The startup files of the shell in a Claude
  Code agent's private home and Claude Code's shell snapshot folder are empty and read-only too,
  since its shell reads them before every command, so nothing written there runs in place of a
  command a rule allows; Claude Code runs commands without a snapshot. On Host network a folder on
  PATH under the private home that the host lacks is empty and read-only on every runtime, so no
  program the agent writes there runs in place of the one a command names; in its own network, where
  its shell runs unasked anyway, an install may make it. PATH holds no empty or relative entry,
  which the shell reads as the current folder, and the snapshot folder is made a plain folder before
  launch. A sandboxed agent's file tools MUST NOT edit a repository's `.git/config` or
  `config.worktree` (a linked worktree's too) or its hooks; its shell may still write git config
  into a checkout it was given.
- SBX-28: The user MAY set up the terminals they open in a sandboxed agent (This agent, API-34) with
  one file of aliases, functions and prompt settings, at most 16 KB, and a list of at most 12
  folders or files of their own; both are empty until the user saves them, and while both are empty
  the terminal starts as a bash login shell as before. Set up, the terminal runs the user's login
  shell when it is zsh from the system, with `ZDOTDIR` at the control room's loader, else bash with
  the loader as its rc file (`--rcfile`); either loader reads the system's login profile and then
  the user's file. The control room keeps the file and the list in its own home, which no sandbox
  shows. That one shell runs in a mount namespace of its own. Its home, and its `HOME`, is a tmpfs
  at the user's home path, which no folder the agent writes holds, whatever the agent's layout;
  every variable and PATH entry that named the agent's home names it instead. The tmpfs holds the
  listed paths read-only, each at its place under the home or at its own path outside it, and what
  the sandbox mounts beneath the agent's home (ssh files, the user's toolchains, the blank startup
  files and the runtime's files); the agent's work folders stay at their own paths, and the agent's
  private home is not shown. Its `/tmp`, `XDG_RUNTIME_DIR`, history, tool state and caches are a
  folder of the agent's that no sandbox of the agent mounts. Readline reads the control room's
  settings file, or the user's listed `~/.inputrc`, and PATH keeps only absolute folders the agent
  does not write. The control room MUST NOT place this home, or any mount of the terminal's own, in
  a folder the agent writes. The agent's runtime shell, its `!` and one-off commands, its subagents
  and maintenance sessions and every shell they start MUST NOT read the file, see a listed path or
  learn the list, and the agent MUST NOT be able to change a listed path or put its own in its
  place, by moving its home or any folder in it, before or while the terminal runs. The startup
  files in the private home stay empty and read-only (SBX-13). The terminal still opens in the
  agent's folders, so a program that runs from there, such as a git-aware prompt reading the
  repository's config, a script or an editor's project settings, may be the agent's code, and it can
  read the file and every listed path and write the terminal's state folder. The work folders, the
  runtime's files and `~/.pki/nssdb` under the terminal's home are the agent's writing, so a tool
  the user runs there that reads them, such as the runtime's own CLI, reads the agent's files. A
  listed path MUST resolve through its links to an existing path that is not the home or above it,
  `/` or a folder the sandbox makes for itself, the control room's or the runtime's data, a path the
  sandbox hides, a runtime login, browser profile, key store or shell startup file, a file named
  like a key, credential or env file, or a folder an agent can write; a path that stops passing is
  left out when a terminal starts, and the list says why. Names in a listed folder that look like
  keys, credentials or token configs, and a file line that looks like a credential, are saved with a
  warning that names them, not refused; while an agent runs unsandboxed, the setup says it can
  already read and write anything the user can. An error in the file shows as the shell's own
  message and the shell still starts. Only the user reads or changes either: the server MUST refuse
  the EA, agents, mods and paired devices, no EA or Seti tool reaches them, and `request_change`
  cannot propose them. Each change is audited with the file's size or the list's paths, never the
  file's text. The terminal's state folder is never part of an agent's archive bundle, export or
  Files view, and Clean leaves it alone. The home terminal and an unsandboxed agent's terminal run
  the user's own shell with the user's own startup files and are unchanged.
  Why: the file and the listed folders are code and configuration that run in the user's terminal
  with whatever the user types there, so whoever could write them could act as the user; and since
  code from the agent's folders can still run there, what is listed is what the user would show the
  agent.
- SBX-14: In every working folder of a sandboxed agent, on every runtime, the folder's runtime
  settings that exist (Claude Code's project and local settings and hooks folder, `.mcp.json` and
  Codex's folder config) MUST be read-only to the agent. A settings file of the agent's own folder
  that was missing when a sandboxed session started, and appeared since, may be the agent's own
  writing: until its content changes outside every agent's session, its allow rules MUST NOT
  apply, neither in the control room's gate nor in the runtime, and its tool servers stay off;
  its ask and deny rules apply. A running session takes no change to its folder's settings; the
  next session reads them. The control room records each file it holds back.
- SBX-15: A sandboxed agent's sessions keep and load their runtime's memory in the agent's own
  memory folder, its own project's, whatever repository its folders belong to, so they load what
  its dreams edit. The memory folders of the checkouts behind its folders, which other sessions of
  those repositories share, are mounted read-only, and its prompt names each one's index. Seti
  copies nothing between the folders and writes nothing into the agent's folders for this. An
  unsandboxed agent's sessions keep the runtime's own choice.
  Why: a runtime that keys memory by repository would give an agent in a worktree the memory
  every session of the repository shares, the user's own included, and not the folder its dreams
  tidy.
- SBX-18: Docker is a per-agent switch, off by default. Only the user turns it on or off; the
  server MUST refuse the EA, agents and mods, and an agent may only propose it with
  `request_change` (`/seti:access docker on`), which the user's own Allow applies. Each change is
  audited. With it on and the host able to run it, a sandboxed agent gets a container engine of
  its own and `DOCKER_HOST` names its socket; the host's Docker daemon and socket are never used.
  It MUST NOT apply to a maintenance session. An unsandboxed agent reaches Docker as the user
  does, so the switch is not a control there and the access dialog says so. With Host network on
  the switch is unavailable, since the engine needs the sandbox's own network: Docker on refuses
  Host network, and Host network on refuses Docker, until the other goes off. Where the host lacks
  `newuidmap` and `newgidmap`, a subordinate id range of 65536 for the user, the engine's
  programs or systemd user scopes, the switch is disabled and names what is missing. While other
  agents hold every id slice on the host, or Seti keeps the agent's engine stopped for its disk
  budget, the switch MUST NOT read as running: it names the holders ("Docker is in use by <agent>;
  this host allows one at a time") or the stop and what starts it again.
- SBX-19: The engine MUST run as the user, in a user namespace that maps the user to root and a
  slice of 65536 of the user's subordinate ids after it, mapped by the host's setuid helpers,
  behind the agent's own sandbox mounts; dockerd runs one user namespace deeper, so those mounts
  are locked against it and its containers. No two running engines on a host map the same slice,
  whichever Seti of the user runs them: a slice is marked in a folder every Seti of the user on the
  host shares, and a mark whose process no longer runs is taken over. With every slice held, the
  agent's sandbox starts without Docker and its engine log says why. A slice is freed when the
  switch goes off or the agent is archived even if the clean-up fails, and Seti frees the slices
  of agents that are gone, archived or switched off as it starts.
  The agent's sandboxes start from the engine's first user namespace, beside dockerd's rather
  than inside it, so container root holds no capability over the agent's user, mount or pid
  namespace. Seti MUST NOT filter the Engine API. The engine's network holds only loopback, its
  bridges and a bridge to the agent's egress proxy, so image pulls, builds and containers reach
  only the agent's allowlist; the docker CLI passes that proxy into containers and builds. Every
  sandbox of the agent joins that network, so published ports and `network_mode: host` are the
  agent's own localhost. A container or exec that shares that network MUST NOT hold
  `CAP_NET_ADMIN`, `CAP_NET_RAW` or `CAP_SYS_ADMIN`, whatever it asks for, so it cannot change the
  addresses, routes or filters of the agent's loopback or read its traffic to the proxy; the
  engine's runtime drops them from every capability set before runc starts it, refuses what it
  cannot read, and builds get no host network. The engine's scope and every scope of the agent share one systemd slice
  held to the agent's memory, CPU and task caps, whose limits the engine cannot see.
- SBX-20: The engine starts with the agent's first sandbox while the switch is on, and stops when
  the switch goes off, the agent is archived or Seti stops, taking its containers with it. Other
  sandboxes of the agent, such as a terminal or a one-off command, MUST join the running engine
  and never restart it. Only the agent's own session, which starts while the agent is idle, MUST
  restart it when the agent's folders, home access, SSH or hidden paths changed since it started;
  the switch says so before Docker goes on. The old engine has exited before the new one starts.
  It MUST NOT start, and its pulls MUST be refused before they connect, while the disk has less
  free space than its floor or its free space cannot be read. The floor is the larger of Seti's
  failure level for the disk (5% free) and the engine's 20 GB storage cap plus 10 GB, so 30 GB on
  a small disk and 50 GB on a 1 TB disk; the switch, the log and `seti doctor` state it in GB. It
  stops when the disk falls under that floor (checked every 15 s) or its storage stays over 20 GB after Seti prunes
  unused images and build cache (checked every minute). An engine stopped for the disk starts
  again once the disk has room; one stopped for its storage stays stopped until the switch goes
  off. Its storage lives in the agent's sandbox home and `/tmp`. Turning the switch off,
  archiving the agent and Clean MUST first give the user back every entry in the agent's writable
  folders that a container handed to an id of the agent's slice; then switch-off and archive
  remove the storage from inside the slice.
  Why: a filter in front of the host's root daemon is a parser against the daemon's, with root
  on the host as the prize; a rootless engine behind the sandbox has no such parser.
- SBX-22: A rooted agent's (ENT-26) sandbox binds its `rw/` read-write as one mount at its host
  path, with `$HOME` at `rw/home` and `/tmp` a link to `rw/tmp`, so hard links and renames work
  between its home, `/tmp` and working folder; `/tmp` is a bind of `rw/tmp` instead only where a
  folder the sandbox mounts lies under `/tmp`. `files/` is read-write and `run/` and `ssh/` are
  read-only at their sandbox places; the root itself, `secrets/` and every other agent's root
  MUST NOT be visible. No folder inside `rw/` is mounted again and no shared package cache is
  mounted, so every tool's cache stays in the agent's own home; toolchains are read-only at their
  host paths and again at the same places under `rw/home`, and the ssh files at both homes, since
  ssh reads the home of the user's account. Outside the sandbox the agent gets the same folders,
  its runtime process and `!` commands get `TMPDIR` at `rw/tmp`, and it keeps the user's home;
  nothing holds it there, and its prompt says so.
  Why: two bind mounts of one disk are two mounts, and a link across them fails, so a tool that
  links from its cache copied every package into every checkout.
- SBX-23: Before every start of a rooted agent's sandbox the control room MUST check that `rw/`,
  `rw/home`, `rw/tmp` and `rw/work` are each a real folder, not a link, and refuse to start
  otherwise, naming the folder. A `rw/tmp` that is simply missing inside a real `rw/` is made again,
  mode 700, and audited instead; a missing `rw/home` or `rw/work`, or a link anywhere, still
  refuses. Inside the agents root a sandbox MAY mount only the agent's own
  `rw/` and `files/`; a folder above the agents root MUST be refused for a rooted agent and is
  covered over it for an older one.
  Why: the agent can rename those folders and plant a link that the control room would then
  follow on the host.
- SBX-24: A failed turn MUST read as its cause, from an ordered table of rules over its error
  text, the same words in the agent's notice, its row, the push and the EA's update: a path the
  sandbox kept out names the path and offers that folder (KIT-4); a host the proxy refused names
  it and offers Allow host, the user's answer to a host request; an SSH key error points to the
  agent's SSH access; an MCP sign-in names the server and its sign-in; a memory cap that ended the
  turn names the cap; the model provider's 5xx is told from Seti's proxy and from an MCP server's;
  anything else reads `Stopped with an error` with the error's first line, and no cause is
  guessed. No hint, failure, prompt or document MAY advise turning the sandbox off. Where nothing
  narrower exists yet (traffic that is not HTTP, such as SIP or UDP, and a service on the host's
  own localhost or Unix socket), the hint MAY name leaving the sandbox, only as its last sentence
  and with its consequence: the agent can then read the user's home and Seti's own data.
  Why: advice to leave the sandbox moved agents out of it for needs that Docker, a folder, a host
  or a connection meets.
- SBX-21: The user MAY turn on Seti's proxy for an agent while it runs unsandboxed; it is off for
  every agent until then, only the user changes it (ACT-3), and each change is audited and noted
  (ACT-7). While on, the agent's egress proxy also listens on the host's loopback, on a random
  port it takes again across restarts where free, and serves only requests that carry its token
  as Basic proxy credentials (407 otherwise); a request addressed to the listener itself is
  refused, except the AWS credentials path with its own token. The agent's runtime process,
  terminals and `!` commands get the proxy's URL with the token in `HTTPS_PROXY` and `HTTP_PROXY`
  (both cases), `NO_PROXY` for loopback, `NODE_USE_ENV_PROXY`, the CA variables of EGR-4 naming
  the CA's public files, its connections' placeholders and, with a code-host token in its
  credential, `GH_TOKEN` as a placeholder and the git settings a sandbox has. The proxy applies to
  that traffic what it applies to a sandbox's (EGR-1 to EGR-21), without ssh or AWS. Nothing holds
  the agent to it, so the control MUST say it is not enforced. The control sits beside Docker's
  (SBX-18) in the agent's access; for a sandboxed agent it MUST say the proxy always applies there
  instead of offering a switch. With it off, nothing of the proxy reaches the agent and its process
  and terminals keep the keys they had.
  Why: the owner turned the sandbox off for an agent that needed Docker and wanted its traffic to
  keep his credentials, rules and audit.
- SBX-25: Host network is a per-agent switch, off for every agent, for a sandboxed Claude Code
  agent only. Only the user turns it on or off; the server MUST refuse the EA, agents and mods,
  no tool and no Seti command changes it, and an agent cannot propose it. With it on the agent
  runs in the same sandbox, with the same mounts, masks, private home, folders, environment and
  caps, except that it shares the host's network namespace: no bridge to its proxy starts; its
  egress proxy also listens on the host's loopback as SBX-21 describes, and its processes get
  that listener's URL with the token in the proxy variables and the AWS credentials address
  without it, and no model base URL, so the runtime's model calls take the proxy as a proxy;
  `AWS_EC2_METADATA_DISABLED` is set; the file `/etc/resolv.conf` names is bound read-only where
  it lies under `/run`. Before the command runs, a Landlock domain MUST handle TCP bind with no
  port allowed, so nothing in the sandbox binds a chosen TCP port, neither to serve one nor to
  meet a client on a port Seti or another service leaves free; a listener on an unbound socket
  gets a random port from the machine's ephemeral range. Outbound TCP, UDP bind and unix path
  sockets keep working, and from Landlock ABI 6 the domain is also scoped from the host's
  abstract unix sockets. Since Landlock sees only TCP sockets, a seccomp filter MUST refuse with
  EPERM inet sockets of any protocol but the default, TCP, UDP and ICMP (so no MPTCP, SMC or
  SCTP), every family but inet, unix and netlink, TCP_ULP, IP_LOCAL_PORT_RANGE, i386's
  socketcall for socket and setsockopt, io_uring, and every call of an ABI it does not know.
  Host network is refused for the install, with the reason in the UI and the doctor, where the
  kernel lacks Landlock TCP rules (before Linux 6.7, or Landlock off), where a default stream
  socket is not plain TCP, or where the machine's ephemeral port range covers Seti's, the EA's,
  PostgreSQL's or Redis's port without reserving it. An open sandbox that cannot apply its
  rules, finds stream sockets are not TCP, or finds the range now covers one of those ports does
  not start, and the doctor names the agents it holds back. Its SSH hosts are off and its
  ssh-agent socket is not mounted, since only the proxy may carry ssh to them; Docker is off
  too. The proxy refuses hosts off its allowlist as in the sandbox; nothing forces the agent's
  traffic through it, and its prompt and the sheet that turns it on say so. Its shell commands
  that are not read-only are not allowed by the built-in rules (PERM-4) and GRD-2 applies, while
  its file tools count as sandboxed. Its runtime, terminals and `!` commands run in that sandbox;
  its maintenance sessions, one-off calls and the agents it starts run in the sandbox on its own
  network. Turning it off ends its terminals at once, and its session with its background work
  at once or, while a turn runs, as that turn ends: at every turn's end and when the control plane
  starts, the session of an open sandbox whose agent no longer has Host network is ended, and no
  next turn reuses it, background work or not. Host network goes off with the agent's sandbox,
  and for every agent when the sandbox goes off on the install, each with its transcript line.
  Why: traffic that is not HTTP, such as SIP or UDP, and services on this machine need the
  host's network, not the user's home, keys or Seti's data.
- SBX-26: Turning Host network on MUST carry the user's reason: SIP or UDP, Service here, or
  Other with a note of 10 to 200 characters, refused (422) when it looks like a credential.
  Before it goes on, the control room reads whether the firmware (`/sys/class/dmi/id`) names a
  cloud vendor and tries a TCP connection to the cloud metadata addresses (`169.254.169.254`,
  `fd00:ec2::254`, `fd20:ce::254`, `100.100.100.200` and AWS's container addresses
  `169.254.170.2`, `169.254.170.23` and `fd00:ec2::23`, port 80, half a second, nothing sent).
  When the firmware names a cloud or an address opens or does not refuse in time, the change is
  refused (428) until the user also confirms that the agent may use this machine's cloud
  identity, including every role the control room assumes with it. Where only a timeout was
  seen, the agent keeps that yes and is not asked again; the change is still audited with the
  check's result. The doctor names the agents
  already on Host network when it finds the same, so the user asks each again. The reason is
  stored on the agent until Host network goes off, and audited with the change and whether the
  metadata address answered; the transcript line (ACT-7) names the reason, never the note.
- SBX-27: While an agent runs on Host network, the control plane MUST sample its sockets every
  30 seconds: the socket inodes its processes hold, found as the process tree below the one the
  control room started with the agent's id (the sandbox's PID namespace keeps that tree whole),
  matched in the kernel's TCP and UDP tables of each network namespace those processes are in. A
  pid whose start time differs from the walk's is left out, since another process took it over.
  Each sample adds one to the agent's UTC day row for each distinct protocol, peer address class
  (`loopback`, `private`, `metadata` for the addresses SBX-26 names, `public`, or `bound` for a
  UDP port outside the machine's ephemeral range that it holds with no peer) and port (the
  peer's, or the one it bound). Listening TCP sockets, the connections they accepted and those to
  its own proxy are left out. No address beyond its class, no payload and
  no process is stored; past 200 keys per agent and day further ports count as port 0. Rows are
  kept 35 days and are not audited. It reads only the tables and the processes' fd links, never a
  packet, and nothing it reads changes what the agent can reach.
  Why: the traffic that is the reason an agent is on Host network goes around its proxy, so
  without this nothing could say later whether the agent still needs this machine's network.

### 7.3 Egress

- EGR-1: The proxy allows, in order: the model provider; the agent's connection hosts; cloud
  endpoints when on; SSH first hops of usable hosts; the shared and the agent's allowlist (exact
  host, `*.suffix` or a host pattern (EGR-20), port 443 unless given). It refuses anything else, naming the host, and MUST
  refuse a name that resolves to a loopback, unspecified or link-local address or a cloud metadata
  address, in any IPv6 or IPv4-mapped form; a name that resolves to a private network address
  stays reachable.
- EGR-4: The proxy terminates TLS only for hosts where it adds a credential, with a local CA
  name-constrained to them whose key stays outside the sandbox. Other hosts are tunnelled unread.
  A sandbox trusts those CAs through the system bundle and the usual CA variables and, when the
  host has certutil, through its own copy of an NSS database at `~/.pki/nssdb` that holds their
  certificates only, trusted for TLS servers, so browsers inside trust the proxy too.
- EGR-5: A placeholder is `seti-secret-<name>-<32 hex>`, in the connection's variable. The proxy
  swaps it for the value in the URL path and headers (Basic auth too), on the connection's hosts
  and port 443 only. A readable request that carries a placeholder elsewhere MUST be refused (403)
  and audited. A connection with no value answers 502. The agent is told where the value is
  swapped, and in which connections' bodies (EGR-15). Each sandbox start writes the placeholders
  of the agent's connections, never a value, to `/run/seti/env.sh` (0600, read-only inside, never
  in a git checkout), which `BASH_ENV` names. When the user places a connection in the agent's
  credential, Seti hands its running proxy the credential's connections at once, read and checked
  as at a start, keeping the rest of its grant (login, MCP sign-ins, denied connectors), and
  rewrites that file, so the next bash command has the variable; another shell, or a process
  started before then such as an MCP server, sources the file.
- EGR-14: On its connections' hosts, except the agent's model hosts (EGR-17), the proxy reads the
  body of a JSON, form, multipart or plain text request without a content encoding, holding at
  most 1 MiB, before anything goes upstream; every other body streams on unread. A held body
  carrying a placeholder toward a host its connection does not allow, or of a connection with Body
  off, MUST be refused (403) and audited as in EGR-5, naming the connection and never its value,
  and nothing is sent upstream. The refusal says nothing was sent and what to do: send the value
  in a header or the URL, or ask the user for Body, which it never suggests for a connection on a
  model provider's hosts, and it never suggests turning the sandbox off. A body
  over 1 MiB streams on while the proxy watches the rest; a placeholder in it cuts the request off
  and answers 413. A held body goes upstream with its exact length.
- EGR-15: A connection's Body setting is off by default and only the user changes it. With it on,
  the proxy swaps the value into a held body (EGR-14) on the connection's hosts, never on the
  agent's model hosts (EGR-17): string-escaped
  in JSON, URL-encoded in a form, raw in plain text and in a multipart text field (no file name,
  no type or `text/plain`), never into another body type. A value with a line break in a
  multipart field, or a placeholder in a file part or a part header, is refused (422) rather than
  sent with the placeholder. On such a connection's hosts a JSON, form, multipart or plain text
  body with a content encoding is refused (415), since it cannot be searched. The setting travels
  in the value-free grant (NODE-8). Response bodies are not scrubbed.
- EGR-7: A header "added by the proxy" is set from its template on every request to the
  connection's hosts, first matching rule winning. The code-host token is the credential's one for
  the owner named, else its GitHub App's installation token when the App is installed on that
  owner (SEC-23), else its default, never another credential's; a connection's minted tokens are
  cached until near expiry and renewed on 401, while App installation tokens follow SEC-23 and are
  not renewed on a 401. When a rule has no value for a request, the agent's own header
  passes only if the agent's allowlist names the host; otherwise it is dropped.
- EGR-10: Cloud credentials are short-lived, from the credential's role, served by the proxy,
  never the host's own. SSH is off by default; a host is usable only with a login (a key or a
  password, EGR-23) for it and every jump host, with pinned host keys and only those logins' keys.
- EGR-12: Tool servers an agent leaves out MUST be denied to its runtime and get no proxy sign-in.
  A local server of other directories is left out unless the agent, its credential or a default
  turns it on, as the agent's server list shows.
- EGR-13: A maintenance session's proxy allows the model provider alone, with the agent's model
  login: no connection, allowlist, claude.ai connector, cloud or SSH, and no placeholder is issued.
  It carries the agent's model hosts (EGR-17), and audits each request it refuses for a
  placeholder as the agent's own proxy does (EGR-5).
- EGR-16: A host the proxy refuses as off the allowlist answers 403 with a body that tells the
  agent retrying will not help and to ask with `request_change` (`allow_host`, with the port when
  it is not 443) or tell the user, and a reason phrase that names the host, since some clients
  show the agent only the status line; the body and the phrase name `host:port` when the port is
  not 443. Claude Code's `WebFetch`, refused before it sends anything, MUST get the same advice,
  and be told that whoever lacks `request_change`, as a subagent may, reports the host to its
  caller. Each refusal is reported with its running count (the first at once, then at most every
  few seconds) as a service log line that names the agent, the host and the port and nothing else.
  The first refusal of each host and port for an agent MUST add one quiet transcript line naming
  them, audited once; later refusals raise the count that line shows and add nothing else, in a
  separate node as in one process. Only a single host name or address the user could allow gets a
  line, never a wildcard or any other text, at most 20 hosts and ports per agent, and nothing of
  the request but the host and port is recorded; a line recorded without a port is port 443. The line's Allow host files the host request and answers it with the
  user's own Allow (for the agent, or every agent), refused to the EA and agents (403) and to a
  host the agent was not refused (404). A refusal alone never puts the agent in Needs you.
- EGR-17: An agent's model hosts are the hosts of the provider its runtime calls, as the provider
  registry lists them, and for an agent on a custom endpoint (RT-17) that endpoint's host, carried
  in its value-free grant (NODE-8) and fixed by the runtime and model the user chose: nothing in
  the sandbox, a request or a connection adds one, and a grant naming as a provider's a host no
  provider serves is invalid. On a model host the proxy never reads a request body and never swaps
  a value into one, for any connection and with Body on or off, so a placeholder printed into the
  conversation travels to the model as plain text and later model calls keep working. The URL
  path and header swap (EGR-5) applies there as on any connection host, and a placeholder in a
  header or URL toward a host its connection does not name is still refused.
- EGR-18: When the host's sign-in to an MCP server the agent uses expired and cannot be refreshed,
  the proxy MUST answer that server's calls itself with 403 and a body naming the server, saying
  retrying will not help and the user signs in again on its card, instead of sending them without
  a token; the service log names the agent and the server, at the pace of EGR-16.
- EGR-19: On GitHub's hosts the proxy MUST apply one policy to every request that writes and carries
  the code-host token, whichever process in the sandbox sends it. A write is any method but GET,
  HEAD and OPTIONS on github.com, api.github.com and uploads.github.com, except a fetch
  (`git-upload-pack`), an LFS batch that only downloads and a GraphQL request whose every operation
  is a query; a push's refs advertisement is a read. A write that asks for a protocol upgrade
  (`Upgrade` headers) is refused with 403 before it gets a token or a hold, since GitHub has no
  write that needs one. A request that names another method than its own (an
  `X-HTTP-Method-Override`, `X-HTTP-Method` or `X-Method-Override` header, a `_method` parameter, or
  a `_method` field in a form body to the API, or a form body it cannot read in full) is refused
  with 403 the same way. The proxy reads a path as GitHub's router would: repeated and trailing
  slashes and dot segments gone and escapes of letters, digits and `-._~` decoded. A write whose
  path is not already in that form, that reads otherwise in lower case or with every escape decoded,
  or that has a `;` in its path, and a request to `/graphql` with a query string, ask as a merge
  that names no pull request. A ref the API moves or deletes (`/git/refs/<ref>`) is read as GitHub
  reads it: decoded once, with an optional `refs/` dropped and repeated slashes squeezed, so
  `heads%2Fmain` and `refs/heads/main` are the branch `main`; a ref that does not decode cleanly to
  a branch or tag asks as a merge. A repository the API names by id (`/repositories/<id>/...`) is
  read by the same rules as `/repos/<owner>/<repo>/...`, under the name GitHub gives that id; one
  Seti cannot name asks as a merge. A GraphQL write or a push whose body the proxy does not read in
  full (larger than 1 MiB, compressed, or a push whose refs do not parse) asks as a merge that names
  no pull request. The proxy reads the refs a push updates from the head of its body, a REST merge's
  method, a repository, release or pull request change and a contents commit's branch from its body, and a GraphQL
  request by parsing its documents as GitHub does: the root fields of each mutation, through
  fragments and inline fragments and by field name, never an alias or a fragment's name, with each
  argument read from the variable the document passes or its default. Each write has kinds:
  `comment`, `pr`, `review`, `issue`, `label`, `rerun`, `workflow`, `release`, `push` (a commit
  through the contents API or `createCommitOnBranch` too) or `write`; `merge` for
  `PUT .../pulls/<n>/merge`, `mergePullRequest`, `enablePullRequestAutoMerge`, `enqueuePullRequest`,
  `mergeBranch`, `updateRef`, `updateRefs`, `POST .../merges`, and a push, commit or branch moved
  through the API (`PATCH .../git/refs/heads/<branch>`) that updates the repository's default branch
  or a protected one. The proxy asks GitHub about each branch with the write's own credential, never
  showing or logging it, and keeps an answer for a minute: the default branch, the branch's
  protection flag, and its rulesets, which protect it with any rule but those that only shape
  commits, names and files or guard deletes and force pushes, a rule Seti does not know included.
  Where that credential cannot read rulesets, the default branch and the protection flag decide. A
  branch GitHub does not answer about in time, or answers about with an error, counts as protected
  and is asked about again next time. Where the proxy said nothing, the host's gh decides the same
  way, its answers kept ten minutes. A push to the head branch of an open pull request of the
  repository that has auto-merge on counts as a merge too, since GitHub merges what it pushes once
  checks pass; a branch of a fork counts with the pull requests of the repository it forks. The
  proxy keeps an answer that a branch is a base one for a minute and one that it is not for 20
  seconds, and forgets the latter for the credential once a merge or destructive change of its goes
  on, so a branch that gains auto-merge or protection through the agent is held at its next push. A
  contents commit that names no branch reaches the default. A GraphQL request asks as a merge that
  names no pull request when Seti cannot parse it or expand a fragment, when it runs a merge or a
  commit beside another mutation, when it runs more than 20 mutations, or when a merge's pull
  request or a commit's repository and branch do not resolve to one value; such a merge never reads
  as one pull request's merge. A write may also have a destructive kind, and has `merge` beside it
  when it merges too: deleting a repository; deleting a branch that is the default, protected or the
  head of an open PR by someone else; deleting a tag a release uses; changing branch protection or
  rulesets; changing visibility, collaborators or team access; publishing a release (a draft
  passes); deleting a release, asset or package; or setting or deleting secrets, Actions variables,
  deploy keys or webhooks. The user's rules decide first: `GitHub(<kind>)` or
  `GitHub(<kind>: <owner>/<repo>)`, the repo part `*` for every repository of an owner, are Allow,
  Audit, Ask or Deny rules, global or per agent, read only by Seti and never handed to a runtime; Deny
  wins over Ask over Audit over Allow, and an Allow or Audit covers a write only when the rules cover
  every kind it makes. A `merge` rule MAY name the branch merged into,
  `GitHub(merge: <owner>/<repo>@<branch>)`, the repo part `*` as before; the branch is matched whole
  and by case, as GitHub tells branches apart, a leading `refs/heads/` is dropped and a comma is
  refused. The rule editor warns when none of the repositories Seti knows in the rule's scope that its
  `gh` can read has the branch (`POST /permissions/rules/branches`, the user's only).
  The proxy takes it from GitHub's answer about the pull request as the write arrives, not from a kept
  answer or the agent's words, and for a push, commit or ref change from the refs the write moves. When
  such a rule could decide the write and a branch is not known (GitHub does not answer, the write names
  no pull request, or auto-merge would merge later into what may be another base by then), the write
  asks, naming the rule, unless a Deny rule refuses it first. A branch that is itself the head of an
  open pull request with auto-merge on, or that GitHub does not answer about, leaves the branch not
  known too, since the merge goes on into another. While a merge rule in scope names a branch, a write
  that may change where a pull request merges asks as well, whatever its kind: a pull request's base
  set through REST or `updatePullRequest`, a branch renamed, the default branch changed, a branch
  deleted that open pull requests merge into, a body the proxy cannot read for one of these, or a push
  of more refs than the proxy reads. That also keeps an auto-merge the user approved on its base. A
  merge whose repository is not known asks while any Ask or Deny merge rule names a repository. The
  user's answer to the command that names the write stands for each of these. A write an Audit rule
  names is saved as PERM-38 says before it goes on; when a rule named a branch, Seti reads the branch
  from GitHub again once the record is saved, and a merge that would now go elsewhere is decided again
  or asks, its record `stopped`.
  `GitHub(*)` covers every kind but `merge` and the destructive ones, which a rule must name. When
  no rule decides, the write goes through on an open shell call of the agent's own that names it as
  PERM-15 reads it, or as `gh api graphql` mutations, `gh run rerun`, `gh run cancel` and
  `gh workflow run`, until that call or its turn ends (a merge or destructive change only when the
  user's own allow rule or answer let that call run: a rule the user keeps in Seti or in their own
  Claude Code settings, never a built-in rule, the read-only list or a project's settings file; a
  merge's grant covers only the pull request the command names, by number or URL, never one that
  names none, and the delete of that PR's own branch, and a merge through `gh api` counts as one);
  an Ask or Audit rule on a write of any kind yields only to the user's answer to that command, so
  one write asks once and an Audit rule saves what nobody answered; on a
  `PushTo(<owner>)` rule outside the user's organisations; or in Bypass inside them, except a
  destructive change, so Bypass holds no merge inside them by design. Anything else asks, as it does
  by default. A Deny rule answers 403 at once. An ask is held open at the proxy, with a
  `102 Processing` line every 20 seconds so the client keeps waiting, while one request of kind
  `egress` per write asks the user; the same write sent again with the same body (by its SHA-256)
  waits on that request, and any other write asks on its own. A merge reads as the command
  `gh pr merge <n> -R <o>/<r> --<method>` would under PERM-19, with `--admin` when the agent's own
  command that names it asks for it or GitHub does not confirm within 10 seconds that branch rules
  let the PR's merge through as it is held, `UNKNOWN` and errors included (so it reads "as admin
  past branch rules" and is never `quick`), with the PR's title, checks and reviews read again every
  half minute, and takes Yes and No on a notification when PERM-19 makes it `quick`; its reason line
  says whether the PR is the agent's own, linked to it ("It is <agent>'s own PR", "It is not
  <agent>'s own PR"). The card names the head commit it pins ("pinned at 1a2b3c4", for auto-merge
  "as auto-merge starts", since commits pushed later still merge) and shows the commit subject and
  body the request sets, each cut within its cap with a note saying how much, every zero-width,
  bidirectional, filler, variation-selector or tag character shown as a mark such as `<U+202E>`; the
  proxy forwards the words as sent. Where Seti cannot read the head the card says "not pinned to a
  commit" and Allow lets the merge go as it is. Allow names the head the card showed; when the card
  shows another by then, Seti refuses the answer with 409 and the request waits on. The proxy sends
  the head as the REST merge's `sha` or GraphQL's `expectedHeadOid`, so GitHub refuses the merge
  when the head moved after the user's Allow. A merge the proxy cannot pin so (a GraphQL input not
  passed through a variable, or a body it did not read) gets 409 and goes nowhere. Any other held
  write reads as Seti's headline ("Comment on acme/web#12", "Make acme/web public", every mutation
  it runs in words, also beside a destructive change), never answerable from a notification. The
  reason line says why it asks, or names the Ask rule that holds it, and which process sent it:
  "From <agent>'s own `<command>`", or "From a process <agent>'s `<command>` started". A write of
  ordinary kinds that no Ask rule holds offers Always, which adds `GitHub(<kind>: <owner>/<repo>)`
  for each kind, or with no repository `GitHub(<kind>)`, for the agent or every agent, worded before
  it is added ("Always allow comments on acme/web"); a merge or destructive change never offers it.
  A request has no edit, follows AWAY-2 and PERM-8 with a timeout of at most 15 minutes, and leaves
  the AWAY-8 row when it times out. On Allow the held write goes on; on Deny the client gets 403
  with the user's words; when nobody answers it gets 503, which it may retry. Each held write is
  audited once as `task.egress_write_held` and each that Allow let on as
  `task.egress_write_allowed`, by `system`, with host, repository, kinds, why, method, path, refs
  and mutations, never a header or body. When the control plane does not answer the write is refused
  with 503. Other connections' hosts are not checked this way.
  Why: the push check reads only the agent's own calls, a script an allowed command starts reached
  GitHub with the agent's token for any method, and the owner wanted to allow GitHub work himself,
  by kind and repository, with merges and destructive changes asking. A security review found that
  an upgrade request, a repository named by id and a commit through the API reached the default
  branch unheld, and that variables or a second alias could make a merge's card name another pull
  request than the one GitHub merges. A second review found that a padded or compressed GraphQL
  body, a path spelled with an extra slash, and a request riding on another's Yes passed unheld, and
  that reading branches with the host's own login held every push to a repository it could not see.
  A re-check found that a ref route with an escaped slash escaped both the merge and the delete
  holds.
- EGR-20: An allowlist host MAY be a pattern: `*` stands for one or more letters, digits or hyphens
  and `{n}` for one or more digits, inside the first label only, one per pattern, never across a
  dot (`productionresultssa{n}.blob.core.windows.net`, `api*.example.com`). A leading `*.` keeps
  its meaning of every subdomain at any depth. Matching is on the request's host name alone,
  lower-cased with a trailing dot dropped, after the URL parser turns an international name into
  punycode; an IP address never matches a pattern; the port is matched as written. Adding a
  pattern MUST be refused when its fixed part leaves a registrable domain open (`foo*.com`,
  `*.co.uk`) or when its whole first label varies over a suffix where anyone can create the label
  (`*.blob.core.windows.net`, `{n}.github.io`: "reaches any Azure storage account, including ones
  other people control"). A pattern that fixes part of the first label under such a suffix is
  taken and always shown with the caution that anyone can create a name that fits it. A `*.suffix`
  entry saved before patterns is kept as it is. Patterns widen only the allowlist: connection
  hosts stay exact or `*.suffix`, and the proxy adds a connection's value only on the
  connection's own hosts, never on a host that only a pattern opened.
  Why: GitHub serves Actions logs from `productionresultssa<N>.blob.core.windows.net` with N
  varying, and the owner had answered twenty requests that differed only in N.
- EGR-21: Settings > Sandbox lists each pattern in the shared allowlist with what it covers and its
  caution, and where two or more listed hosts on one port fit a known family's pattern (or one
  listed host fits a listed pattern) offers one row, "N hosts match PATTERN: replace with one
  pattern". Replace, by the user only, swaps those hosts for the pattern in their place, audited as
  any sandbox change, with Undo.
- EGR-22: The proxy MUST count the requests it lets through per agent, UTC day, host, port and
  route (`model`, `github`, `aws`, `ssh`, `mcp` for a host's MCP sign-in, `allowlist`, or
  `connection:<id>`), with writes apart, and record no path, query, header or body. A tunnel the
  proxy does not read counts once; each request it reads counts once, as a write when EGR-19
  reads it as one on GitHub's hosts and when its method is not GET, HEAD or OPTIONS elsewhere. A
  refused request counts nothing. The node keeps the counts in memory and reports them at most a
  minute apart and when it stops cleanly, so a request never waits on a database write and a crash
  loses at most that minute. Past 200 hosts per agent and day, and for a host that is not a plain
  name or address, the requests count under `other`. Counts are kept 35 days, are not audited, and
  change nothing an agent can reach.
- EGR-23: An SSH host logs in with one of the user's keys or with a password, never both. A
  password is sealed like a pasted key (SEC-5) under a new id each time it is saved; only the user
  sets, replaces or removes it, no route returns it, and the audit records only that it was set,
  replaced or removed. The agent's own ssh never holds it: for each usable password host the node
  starts an ssh master in a sandbox of its own (every namespace unshared, loopback bridged to the
  agent's proxy only, no home, and only its own socket folder writable), which serves its control
  socket in a folder the agent's sandbox mounts read-only. The agent's config names that socket for
  the host, so `ssh`, `sftp`, `scp` and `rsync -e ssh` through the alias share the master's login.
- EGR-24: A master MUST make at most one login attempt per launch. A probe in batch mode, which
  sends no password and refuses an unpinned host key, learns the methods the target offers from
  the target's own refusal line, unless the method of the master's last login with the same chain
  is known. The master then uses password, or keyboard-interactive when only that is offered, with
  one prompt and no key, under StrictHostKeyChecking against the pinned keys. Jump hops in a
  master's sandbox are silent and log in to key jump hosts with an ssh-agent of the masters' own,
  which no sandbox mounts, so nothing the agent does to its own ssh-agent reaches them. The
  password reaches the master's sandbox on a file descriptor; askpass hands it to ssh once, empties
  the file, and says so with a nonce chosen for that launch. On a node one login per host runs at a
  time across all agents, and each asks the control plane for the password again first.
- EGR-25: A launch MUST stop every agent's master of the host only when the target itself refused:
  askpass's line with the launch's nonce came and ssh's own whole "Authenticated to" line did not
  follow it, the target's host key did not match, or the target offers no password method. The
  control plane checks that the reporting agent reaches the host, records one of Seti's own reason
  lines on the host, never text a server wrote, and Settings, SSH shows it with what to do. No
  master logs in again until the user saves the password or Check host logs in. Any other failure,
  a jump hop's included, is a miss: three in a row stop that agent's master until its sandbox starts
  again. Logins follow EGR-26. A master runs only while the control plane's
  digest of the host's chain (addresses, users, logins, options) and pinned keys matches the one its
  sandbox was built with, and stops when they differ, as after Stop trusting, which reloads every
  master. A control plane that does not answer leaves masters as they are and is asked again later.
  Check host sends a password only once the host's keys are pinned, and says so until then. The
  password never enters the agent's sandbox, environment, files, process arguments or the ssh
  config, and no log or error names it.
- EGR-26: A master MUST log in only when the agent uses its host: before each use, ssh in the
  agent's sandbox asks Seti on a wake socket in the masters' folder, which its sandbox mounts
  read-only, for a master with room for one more session, and waits while Seti logs in, its
  password jump hosts first; no use, no login. A wake socket holds at most 16 waiting uses and each
  for at most two minutes. A master the server ends, as a gateway does after a number of sessions
  or when a connection idles, or one the agent ends, is gone until the next use. An agent learns a
  host's session budget, how many sessions it takes on one connection, from ssh's own lines after
  the login: k when the server refuses the session channel opening after k sessions, ends the
  connection within five seconds of session k+1 opening, or ends it within five seconds of session
  k ending; never from the agent's own `ssh -O exit` or a refused forward, and never for another
  agent. The budget holds for that agent and host while the host's chain is unchanged, until an
  hour after it last decided a use. A password host with `fresh_connection` enabled instead
  has a fixed one-session limit. When a fresh session cannot be granted, the generated SSH
  configuration refuses the request without attaching it to an existing busy connection.
  A use told a master is ready holds a place on its connection
  until its session shows, ten seconds at most, and the budget counts the sessions served and the
  places held. Before a use that would exceed it, Seti retires the master and logs in again; a use
  waits up to a minute while another session runs or a place is held and is then told the
  connection is busy, and Seti never stops a master that has a session open or a place held. The
  use that teaches
  the budget fails once; its ssh then asks Seti for a master and says Seti logged in again. Logins
  are limited by named constants (`loginLimits` and `AGENT_LOGINS_PER_WINDOW` in
  `server/src/ssh-master-budget.ts`): one agent's master of one host logs in no sooner than 10
  seconds after its last login and at most 6 times in any 10 minutes, and all agents' masters of
  one host on a node at most 20 times in 10 minutes, whoever ended the master. After three logins
  in a row that end within ten seconds without serving a session, that agent's next login to the
  host waits a minute, doubling with each further such login up to an hour; a login that serves a
  session ends the wait. When ssh finds no master, it does not connect to the host itself: it asks
  Seti for one and prints Seti's line for the host (logged in now, logging in, busy, the time a
  limit or a wait allows the next login, or why Seti will not log in), or, when Seti does not
  answer, that Seti is not answering, since the saved line may be stale; and it fails. As Seti
  stops, each host's line says Seti is restarting. When a master ends, the service log gets at
  most ten of its last lines, only ssh's own words about sessions, refused channels (their kind
  only) and the connection's end, with any reason a server wrote cut off, control and non-ASCII
  characters removed, each cut to 200 characters and secrets redacted; they never reach the audit,
  Settings or the agent.

### 7.4 Permission rules and requests

- PERM-1: A rule (`allow`, `audit`, `ask`, `deny`, `review`) applies to one agent or all. `deny` wins
  over `ask` and `review`, which win over `audit` (PERM-38), which wins over `allow`, whichever of
  them are the agent's own.
- PERM-2: Rules and guards decide first; a classifier then allows or turns down each other call.
  A call it turns down never reaches the user: the agent gets the reason and the audit records it.
  A call a `review`, `ask` or `audit` rule names MUST never reach the classifier, in any session (new,
  resumed, after a rule change, a subagent's) and wherever its tool server runs: the runtime gets
  each review and audit rule as an ask rule too, so the call comes to Seti, which asks the user or
  lets an audited one run, or, where the runtime can show no request, is refused.
  A call an `ask` rule matches, or that nothing decides, becomes a request and the agent blocks.
  On a runtime with no classifier that asks before every call (Codex), guards and deny rules
  refuse at once and review and ask rules hold as for any agent. The rules decide there by
  default: a call that no guard, deny, review or ask rule and no safety check stops runs
  unasked, as in bypass, except a call to a tool server on the user's machine, which runs without
  the user only by an allow rule; Seti's safety checks on writes to repository state or to
  configuration that runs code ask there in every mode. The user MAY turn this off for the runtime, and an upgrade MUST keep the
  choice the user stored. Every call that nothing allows becomes a request offering `allow` and
  `deny` only, and a `deny` with a message is refused there since that runtime cannot pass it on.
  Beside each answer the user gives, the implementation counts its own verdict (PERM-12).
- PERM-4: Built-in: reads, search and platform tools are allowed; shell and edits inside the agent's
  folders are allowed in the sandbox only, and on Host network (SBX-25) edits only, so a shell
  command there that no rule allows goes to the classifier, or to the user where the agent's regime
  has none (PERM-13); Bypass still runs it. `gh pr merge` is allowed in the sandbox where the GitHub
  write hold sees the agent's merges (PERM-36). Killing by name is denied. Outside the sandbox an
  edit with a file tool asks of Claude Code's project and local settings and hooks folder,
  `.mcp.json`, a repository's git hooks, the user's `~/.gitconfig` and the shell's startup files in
  the home, all of which run code outside the sandbox; a shell command that writes them is decided
  as any other, and the startup files of the agent's own checkouts are ordinary files. Rules and
  these built-ins match a call by what it does, so a shell command, an edit or a read of any runtime
  is matched as `Bash`, `Edit` or `Write`, and `Read` are, whatever the runtime names its tool.
- PERM-5: Request fields: `id`, `task_id`, `tool_name`, `call_id` (the runtime's id of the held
  call, or null where the runtime gives none; GRD-8), `kind`, `summary`, `description` (what
  the agent says the call is for, as one line of plain text of at most 200 characters, or null),
  `input`, `reason`, `suggestions`, `narrow` (PERM-35), `editable`, `prs` (PERM-16), `plain` (PERM-19), `state`, `edited` (field names,
  GRD-8), `created_at`, `timeout_at`, `timed_out`. Decisions:
  `allow` (this call), `always` (adds the suggested allow rules, scope `agent` or `global`, or
  with `narrow` true the request's `narrow` rule instead), `deny` (optional message to the agent). A call an `ask` rule holds has no suggestions and
  offers no `always`, since an allow rule never lifts an ask rule. A card shows the agent's
  description first, cut to two lines with the whole text in a tooltip, then the call, then the
  implementation's own reason line; the agent's reason line reads the description in place of
  the call when there is one. The reason line is the implementation's own words about why it
  asks: a call an `ask` rule holds names that rule ("Your Ask rule holds this: <rule>"); it never
  repeats the agent's description, and with no known reason there is no reason line. A routine
  reason line, one that says only why Seti asks for that kind of call (a line `REQUEST_REASONS` in
  `shared/` marks routine, a runtime that asks about every call, or the Ask rule that holds it),
  shows in the card's info instead: one info icon named "About this request" in the card's title
  row, which opens on a tap or a click, closes on Esc or a tap elsewhere, and carries the same
  lines as its accessible description. Any other reason line, an egress write's included, and any
  text Seti does not know stays on the card. The info also carries the rule Always adds, the rule
  Just this adds (PERM-35), what Always does on a repeat, the line on an unrecognised server
  (PERM-19) and the countdown of PERM-7 while it is far; the Always and Just this buttons still
  name their rule in their tooltip. Settings,
  Permissions lists the requests that wait by agent with the call as Seti reads it (`summary`),
  and the agent's description, when there is one, as a muted line under it, never in its place.
- PERM-7: Timeout is one install-wide setting: off, 3 min, 10 min, 15 min, 1 h (default), 4 h or
  24 h from when the request was raised. A new value applies to waiting requests. A card shows
  "denies in" and the time left once 10 minutes or less remain, in the warning tone for the last
  5; before that, the time left and the deadline are in the card's info (PERM-6).
- PERM-8: At the deadline the request MUST be denied with `timed_out`. The agent is told nobody
  answered, that it is no judgement on the action, and to carry on or ask again; for a call a
  review or Ask rule holds, also that the rule holds it, so it asks the user or waits for their
  answer, as it is told when the user denies such a call. A timeout adds no
  rule and touches no other request; it leaves a row to acknowledge (AWAY-8). A request whose
  session is gone closes as `cancelled`.
  Why: an agent must never wait on the user for ever, and must not read silence as refusal.
- PERM-10: Bypass is per agent, off by default, set only by the user for 2, 8 or 24 h, and not
  offered on a runtime without a classifier. In bypass
  the classifier does not apply and a call no rule decides runs without a request; `ask` rules,
  deny rules, `audit` rules (which save what runs), guards, review rules, the repeat guard and the sandbox still hold. Merges and
  pushes to a default or protected branch inside the user's organisations, from the agent or
  the processes it starts, go through unasked (EGR-19), which the Bypass confirmation says.
  Turning it off or its expiry MUST take effect at once. Each change is audited and noted in the
  transcript.
- PERM-12: An implementation MAY compute its own decision on each call beside the runtime's, in
  shadow. The shadow MUST NOT change, delay or fail any call, and keeps only counts per day: the
  call's kind and tool, the mode, both outcomes, the deciding step and rule id, never the call's
  input or a rule's text. The user and the EA read them with `GET /permissions/shadow?days=` (1
  to 30, default 7).
- PERM-13: Approval regimes, strictest first: `user` (the user answers every call no guard or rule
  refuses), `rules` (allow rules and the built-in allows run a call, the user answers the rest),
  `classifier` (as `rules`, then a classifier runs or turns down the rest) and `bypass`
  (PERM-10). An audit rule settles a call where an allow rule would: not under `user`. A Codex agent is `user`, or `rules` while the user lets the rules decide for Codex; a
  Claude agent is `classifier`, or `bypass` while its Bypass lasts. An agent that an agent starts
  MUST settle no call more loosely than its starter: a Claude agent started by a Codex agent, or
  by an agent held so, is held to a Codex agent's regime, which follows that setting, and Bypass
  never passes on. The hold is recorded with what was withheld and in the start's audit, lasts
  for the agent's life and leaves Bypass to the user. A Codex agent or a held one MUST NOT import
  sessions, which would run under the classifier. The user's and the EA's starts are not held:
  the EA has no regime of its own and starts agents only in a turn the user began (EA-8).
- PERM-14: When the user lets the rules decide for a runtime with no classifier, each request of
  that runtime's agents still waiting MUST be decided again as a new call would be: one the rules
  allow runs, one a guard or deny rule refuses is refused with the reason, and the rest, one an audit
  rule names included, keep waiting. Only one answer reaches the runtime, the user's or the rules', and it is audited once.
  A request whose turn has stopped is left as it is.

- PERM-15: A command of any agent, on any runtime and in every mode including bypass, that
  pushes to, forks, opens a pull request on or writes through the code host's API to a repository
  outside the user's own, or that writes to such a repository's pull requests, issues or releases
  with the code host's CLI (comment, review, merge, close, reopen, mark ready, edit, lock, unlock,
  update or revert a pull request; open, comment on, close, reopen, edit, delete, lock, unlock,
  pin, unpin, transfer or branch from an issue; create, edit, delete or upload to a release),
  MUST become a request before it runs, reading "Push to <owner>/<repo>, outside your
  organisations", "Comment on <owner>/<repo>, outside your organisations" or the like, one short
  verb per write; it is an ask, never a refusal. The user's own are the
  owners of the signed-in code-host account and its organisations, read on the control plane and
  cached for about an hour, and the owners of the repositories the agent was given. Such a CLI
  write targets the repository of each pull request or issue URL it names, else its `-R`
  repository, else every remote of the folder it runs in, since the CLI may pick any of them (in a
  folder outside any repository the CLI fails without writing, so it does not ask). A
  number the shell computes (a whole computed word without a slash) leaves that repository as it
  is, while a computed owner, repository or URL cannot be placed. A write to one of the user's own
  repositories never asks under this requirement; other rules still apply to it. The
  implementation reads the command past wrappers and nested scripts, and reads a heredoc body
  as data unless a shell reads it (an unquoted body's substitutions still run); follows `cd`, `pushd`,
  `popd` and `git -C`, with `~` and `$HOME` as the agent's home, and variables the same line
  gives one literal value, each only as far as the line surely ran it; resolves a remote or URL
  under HST-2 with the repository's and the agent's own global git config and URL rewrites, in
  the folder as the agent sees it (a sandbox's private home and /tmp included, a worktree's links
  followed as the agent's git follows them); reads a folder that a `git clone <url>` or
  `git worktree add` earlier in the same `&&` list makes by how it is made (the clone's URL after
  the agent's global rewrites, or the worktree's repository); and asks whenever it cannot place
  the target: a folder or variable the shell computes, a folder that does not exist yet ("...,
  from a folder that does not exist yet"), the same command changes remotes, git config or git's
  environment, makes a clone with options that set its remotes or config, sets the code host's
  repository or host variables, or pushes submodules. A command that does none of these writes never asks (reads such as
  viewing, listing or checking a pull request, and GraphQL calls, are not read), and a push to a
  local path does not ask. An allow rule `PushTo(<owner>)`, which only the user adds, lets
  that code-host owner through for every one of these writes; it is never handed to a runtime.
  The proxy asks the same about such writes from any process the agent starts (EGR-19).
- PERM-16: A request whose shell command names GitHub pull requests lists each once in `prs`
  (`url`, `repo`, `number`, `title`, `ci`), and its card shows up to three, then "+N", between the
  reason and the call: the repository's short name and number, the title on one line with
  the whole title in a tooltip, the CI state, and a link that opens the PR. The implementation
  reads them with the walker of PERM-15: `gh pr` `merge`, `view`, `close`, `reopen`, `ready`,
  `comment`, `review`, `checks`, `edit` or `diff` with a number, in the repository `-R` or
  `--repo` names, else the one the folder the command runs in resolves to: the remote
  `gh repo set-default` chose, else the only GitHub repository its remotes name, in the folder the
  agent's shell is in as the runtime reports it for the call, past any `cd` of an earlier call; a
  pull request's
  github.com URL as any argument; and `repos/<owner>/<repo>/pulls/<n>` in `gh api`. A part the
  shell computes, another host, or a line that sets the code host's repository or host variables
  or changes remotes gives no pull request rather than a wrong one. A number whose folder names
  no repository is looked up in the agent's own repositories and those of its linked pull requests,
  and shown, up to three per number, only where that pull request exists open or merged; this is a
  hint for the reader, and the outward check of PERM-15 never uses it. The link is built from the
  owner, repository and number, never taken from the text. The request MUST be shown without
  waiting on them: the pull requests follow with their links, then title and CI from the data the
  implementation tracks or one bounded, cached lookup, which reads merged and closed ones too and
  shows them as such; a failed lookup leaves the link. A request
  whose command names none is shown as before, on every runtime whose command is known.
- PERM-17: Under EA-17 the EA MAY answer a pending tool call or plan: `allow` this call or `deny`
  with the user's message, never `always`, a `global` scope or edited fields. It allows a tool
  call only when the stored input is whole and at most `read_back` characters on one line, read
  back word for word with the reason line and the PRs, or, for a message going outward, as where
  Seti says it goes and its text word for word; it MAY summarise a plan. On a call an EA-10
  announcement MAY stand in for the read-back only where it states the whole effect. Each pending
  request a listing shows carries `digest`, a keyed hash of its fields and its exact call, which
  changes when anything the request asks changes.
- PERM-18: The control plane MUST NOT run a tool for a session on its runtime's word alone. Each
  call that reaches it, a seti tool of the agent's Seti control level (mods' tools among them) or
  a tool of a server on the host (TOOL-15), is decided there on the arguments it received, before
  the tool runs, on every runtime. A call Seti allowed when the runtime asked about it runs once
  with exactly those arguments; any other is decided as the agent's regime (PERM-13) settles a
  call: a guard or deny rule refuses it and is audited, a review or ask rule holds a request the
  user MAY edit, and an allow runs it unless the regime is `user`. A runtime whose own request is
  decided there MUST let the call through, so the user sees one request. A shared tool (TOOL-10)
  runs in the agent's sandbox and never reaches the control plane.
  Why: a process the agent starts in its sandbox can reach the runtime's tool channels past it.
- PERM-19: A shell call's request carries `plain`, Seti's own words for what it does, decided by
  the control plane from the parsed command and never from text the agent supplies: `actions`
  (one line per write, at most two, each `text`, `title` and whether the title is `quoted`),
  `note`, `warn` and `quick`. It is stored when the request is created, read again once after the
  PRs' titles and checks arrive, and every surface (the notification, the chat card, the Requests
  page, the reason line and the EA) shows the same words. Seti names these writes: `gh pr merge`
  ("Merge acme/web#582 by squash, and delete its branch", with the PR's title from GitHub),
  `gh pr create` ("Open a PR in acme/web", quoting the command's own `--title`), `gh pr close`,
  `gh pr ready`, `gh pr review` with one of approve, request changes or comment, `gh pr comment`
  (never its body), `git push` of at most one branch to a remote by name ("Push feat/x to
  acme/web", "Force-push" when forced) and `gh release create` of one tag with no files. The
  repository is `-R`, a pull request's URL, the one the push check of PERM-15 reads for a push,
  or the one PERM-16 resolves for the folder; a PR is named by number or URL only. The `note`
  states facts about the PR, such as "CI passing, approved", with `warn` when its checks fail.
  The summary MUST replace the command as written only when the whole line is accounted for: it
  is literal (no substitution, variable, glob, brace, escape, comment, history mark, control or
  invisible character, and no non-ASCII character outside quotes; only a word's leading `~/`
  reads as the agent's home folder, never `~user`, `~+` or `~-`), complete and flat (no subshell,
  group, loop, branch, background job, heredoc or nested shell), joined only by `&&`, `||`, `;`,
  newlines and pipes, its only redirections merge output or send it to `/dev/null`, and every
  command is a write Seti names with every option one it reads, a read on the read-only lists
  (PERM-4's own list and the built-in GitHub reads, never with a browser), or a leading `cd` to a
  literal folder followed by `&&`. One bare `timeout <duration>` directly before a write is read as
  part of it, since it limits how long the write runs and never changes what runs: the duration is
  digits with at most one decimal part and an optional `s`, `m`, `h` or `d`, and the summary adds
  "with a 90s time limit" (nothing for a zero duration, which sets no limit); it never claims the
  write stops, since a write already sent may land and `--auto` returns at once. `timeout`
  with any option, a missing or computed duration, a second wrapper or a command string (`sh -c`)
  is not read. A line with an assignment or any other wrapper before a command (`env`, `sudo`,
  `nohup`, `nice`, `time`, `xargs` and the like), input piped into a write, an option Seti does not read, a repository it cannot name, more than two
  writes, or a write the push check finds that the summary does not name has no plain words and
  shows as written; when the push check finds a write in it, the request carries the caution
  `write`, so a notification offers only Open. The command as written stays one tap away under
  Command, in full, in the call block of API-30. A
  notification answers it with Yes and No only when `quick` holds: no forced push, no admin merge,
  and a merge's PR open, not a draft, with passing checks or none at all ("No checks on this
  PR"). A PR the host's `gh` does not show as open reads "Seti could not read this PR as open"
  and is never `quick`. The request shows at once with what Seti read of the PR in the last
  minute; until GitHub answers, its `note` reads "Reading the PR..." and it has no Yes. Seti asks
  GitHub as the request opens, waits at most 10 seconds per look and asks again every 3 seconds
  until it answers. While the request waits, Seti reads its PRs' facts again every half minute
  and updates `plain`, so a merge gains Yes once its checks pass and loses it once they fail. On a
  notification the line keeps room for the PR's title, so its buttons stay where they are when
  the facts land.
  Why: the owner reads a merge as its repository, number and title, and a summary that hides any
  part of the line would let a chained command run on a yes to something else.
- PERM-20: A Slack or WhatsApp call's request carries `plain` (PERM-19) too, built by the control
  plane from the call's own arguments and the names Seti learned from Slack's answers (CHN-33),
  with two more fields: `message`, the text the send carries as its readers will see it (Slack
  markup and known ids as names, every link followed by the address it opens unless its label is
  that address, zero-width, direction and tag characters removed, and a joiner or variation
  selector removed unless it shapes an emoji), and `sends`, which makes Allow read
  Send. Slack's `slack_send_message`, `slack_send_message_draft`, `slack_schedule_message` and
  `slack_complete_file_upload` read "Send to #deploys", "Reply in a thread in #deploys", "Message
  Dana", "Draft a message to ...", "Schedule a message to ..." with when, and "Upload "report.pdf"
  to #deploys", naming the file by the call's `title`, else by the `filename` the same turn's
  upload-URL call gave the file id, else "a file"; never by the file id. WhatsApp's
  `send_message`, `send_file`, `send_audio_message` and `send_reaction` name the chat as PERM-29
  says; its reads (`list_chats`, `list_messages`, `search_contacts` and the
  other get tools) read "Read your WhatsApp chat list" and the like, with any search in the
  `note`. Every argument MUST be one the tool's entry accounts for, with the type it takes, and
  the destination a Slack id or a WhatsApp number, linked id (`<digits>@lid`) or group id;
  anything else has no plain words and shows as written. The `note` states a broadcast (`<!here>`, `<!channel>`, `<!everyone>`, a
  user group, or the words `@here`, `@channel`, `@everyone`), a thread reply also posted to the
  channel, attached files, mentions, a name last seen long ago and removed hidden characters. A
  send is `quick` only to a channel or person Seti knows by name with none of those; an upload,
  a file, a voice message, a WhatsApp send PERM-29 keeps Open-only or an unknown channel gets
  only Open, and a review rule (PERM-1) holds the notification to PERM-21. A notification
  never offers Always for a send, only its card does, naming the rule it adds; and when it cuts a
  long message short, Send stays disabled ("Read the whole message first") until More opens the
  whole message, which then stays open. The tool and its arguments stay
  one tap away under Details, in the call block of API-30, and the card's Edit still changes the fields before the send.
  Why: half of all asks are Slack sends, and the owner reads where a message goes and what it
  says, not the tool's name and its JSON.
- PERM-21: A call a review rule or one of the user's Ask rules holds MAY take its answers on the
  notification only when its `plain` words state the whole call and Seti marked them `quick`: a
  command worded in full (PERM-19) or a send whose destination is named and whose whole message
  shows (PERM-20), with Send disabled until a message the notification cut short is opened.
  Every standing reason for Open stays: a broadcast, an attachment or upload, a forced push, an
  admin or draft merge, checks failing or running, a PR Seti could not read, an unnamed destination, a path
  outside the agent's directories, a mode change. Such a notification never offers Always. A
  held call without whole words gets only Open, and its card is unchanged. A merge behind a bare
  `timeout <duration>` (PERM-19) is worded in full, so an Ask rule on `gh pr merge` that holds it
  still gets Allow once and Deny on the notification while its checks pass.
  When several of Seti's checks would ask about one call (the push check of PERM-15, a review
  rule, an Ask rule), the user MUST be asked once: the request carries the strictest caution of
  them (an Ask rule's over the push check's, with both reasons) and one Allow lets the call
  through every check that wanted only the user's yes. A deny rule still refuses it.
  Why: a review asks that the user read the call before it happens, which a notification
  satisfies by showing all of it; nothing partial is ever answerable from a notification.
- PERM-22: A shell line Seti cannot account for in full (PERM-19) still gets a headline when it
  names a write: `plain` carries `actions` for the writes Seti recognises (at most two), `others`,
  the count of every other step, and `steps`, every step of the line as written, in order, with
  the named writes marked and a heredoc's body kept with its command. A write counts only as a
  whole literal step that nothing pipes into, before any step that opens a loop, branch, group,
  subshell or function; a leading `cd` sets its folder, and any later folder change leaves later
  pushes unnamed. Every view MUST show the `others` count beside the actions ("and 3 other
  steps"), so the headline never reads as the whole story. When the push check finds a write the
  headline does not name, the `note` says "Other steps also write to GitHub" in the warning tone.
  Such a request is never `quick`, is `accounted` false so its card answers Allow and Deny, and
  keeps the caution `write`, so a notification offers only Open. The card lists the steps in place
  of the command, in the call block of API-30; the notification keeps the command one tap away
  under Command. Every agent's prompt asks it to run an action that needs the user's yes
  as a call of its own.
  Why: agents wrapped most merges and pushes in substitutions, heredocs and loops, so the
  whole-line rule worded 13 of 83 merges and 1 of 28 pushes.
- PERM-23: An MCP call that no entry of PERM-20 knows, and that PERM-31 does not read as a
  message, gets a generic `plain`: the tool's action
  in words without the server's own prefix and the server's display name ("Save issue in
  Linear"), a `note` with up to three telling arguments by key (title, name, subject, query, id,
  team, project, channel, recipient and the like, each on one short clean line) and the count of
  the arguments it does not name ("2 more arguments under Details"), and a text it writes (body,
  description, content, text, message, comment) as its `message`. A call an entry knows but
  cannot account for shows as written instead. On a server Seti does not recognise as a messaging
  service (TOOL-17) the generic form carries `unrecognised`, and a request that is not `quick`
  says in one line of the card's info (PERM-6) that Seti does not recognise the server as a
  messaging service, so it shows the call's own fields; a `reading` line of PERM-31 takes that
  line's place, on the card itself. The generic form is `accounted` false, so its
  answers read Allow and Deny; it is `quick` only when its name starts with a read verb and holds
  no write word, and it carries no text. Every argument stays under Details. A change request's
  notification and card read as what the change does ("Let this agent reach api.example.com",
  "Add the secret OPENAI_KEY for api.openai.com", "Turn on the MCP server linear"), built from
  the change and Seti's reading of a proposed command, never from the agent's reason.
  Why: the generic form replaces lines like `plugin_slack_slack slack_add_reaction: ...` with
  words, and a change's notification led with a bare noun phrase.
- PERM-24: The user MAY add several rules of one behavior and scope at once by typing or pasting
  a list. The list splits at newlines, commas and whitespace outside parentheses and quotes, so a
  pattern such as `Bash(git push origin main)` stays one rule; a repeat counts once, and a
  parenthesis that never closes stops the list with the fragment named. Before adding, each rule
  is checked by the validator a single rule uses and marked invalid (which blocks adding), already
  there (skipped), or changing from another of allow, ask and deny; a review rule sits beside
  those and never moves them. The rules are added in one transaction, all or none, by the user
  only (the EA and agents are refused), each change audited as its own rule's addition or
  removal. While the behavior is allow, a rule is tagged `sends` when Seti's Slack, WhatsApp or
  Gmail entries know its tool as a send on a server known as that service, or a listed tool of
  another server declares a send (PERM-31), or `deletes` when the server's own annotations mark
  the tool destructive; a tool no entry, probe or listing tells about gets no tag. The notice after adding offers Undo, which in one transaction
  removes the rules the batch made and puts back each mode it changed, audited the same way.
  Why: a server's tools came one paste at a time, and an Ask rule under a new Allow kept asking.
- PERM-26: A send or reaction of a server marked as the user's Slack (TOOL-16) carries `plain`
  (PERM-19) from a table of slack-mcp-server's tools: `conversations_add_message` with
  `channel_id`, `text`, `content_type` and `thread_ts`, and `reactions_add` and `reactions_remove`
  with `channel_id`, `timestamp` and `emoji`. Any other argument (`blocks` among them), a
  `content_type` other than `text/plain` or `text/markdown`, an emoji with colons or a destination
  that is neither a Slack id nor a `#name` or `@name` of letters, digits, `_`, `.` and `-` gets
  the generic form (PERM-23), as do its reads and every call of an unmarked server. An argument
  the tool does not define at all leads that generic form with a `note` in the warning tone that
  names it, "This tool has no "payload" argument; its message goes in "text"", the second half
  when a send lacks `text` and the argument holds text, which the card then quotes as the
  message; the same sentence fills the card's note for the agent if the user denies, so one tap
  tells the agent how to send again. Seti never moves the value to `text` itself. A destination
  given by name shows exactly as given, since the server, not Seti, resolves it: Seti looks the
  name up among the names it learned (CHN-33), and exactly one id shows in the line's tooltip;
  none or several add "Seti does not know this channel" (or person) and the request gets only
  Open. A send reads "Send to #team-core", "Message @dana" or "Reply in a thread in #team-core",
  quotes `text` as Slack will show it, with its content type as its `format`, shown after the
  facts and never part of them: "Plain text" quotes it as written; `text/markdown` (the server's default) quotes it as the server posts it,
  which drops each line break inside a paragraph so the lines run together with nothing between,
  while blank lines, list items, quotes, headings and code keep their lines, and the format reads
  "Markdown: Slack joins 3 line breaks" (or "Markdown" when it joins none). A send whose
  Markdown joins a line break carries `breaks`: the arguments that keep them (`content_type:
text/plain`), the message quoted as written and the format then; the card offers it as the Line
  breaks toggle, and an answer with `keep_breaks` sends those arguments and nothing else
  changes, the text byte for byte included. Seti never rewrites the text to keep its breaks.
  `keep_breaks` is an edit (GRD-13): the EA is refused it, and an agent with the server reads one
  line saying that the message goes in `text`, that Markdown joins single line breaks, and
  naming `text/plain` or blank lines between paragraphs. The send takes notes, `quick` and broadcasts as PERM-20 and edits as
  GRD-13. A reaction
  reads "React :eyes: to a message in #team-core" or "Remove your :eyes: reaction from a message
  in #team-core", answers Yes or No and has nothing to edit. A rule for these tools is tagged
  `sends` (PERM-24).
- PERM-25: A Gmail call's request carries `plain` (PERM-19) from a table of the tools of Google's
  Gmail MCP server, with every argument its schema names and the type it takes; the server is
  known as Gmail only when the user's config or a plugin declares it at an https URL on
  `gmailmcp.googleapis.com`, whatever its name, and a call with an argument the table lacks, or
  any call of another server, gets the generic form (PERM-23). An email (`send_message`, `reply`,
  `forward`, `create_draft`, `update_draft`) carries `email`: To, Cc and Bcc with every address
  in full (Bcc never hidden), the subject (empty reads "No subject"; null for a forward, which
  sets none), the attached files' names and whether the user's signature is added. It reads
  "Email ada@example.com and 2 more", "Reply to ...", "Forward to ...", "Draft to ..." or "Send a
  saved draft"; a reply without recipients and a forward name the sender and subject an earlier
  Gmail read of the same turn gave the message, and Seti never fetches mail for the card (an
  allowed reply is planned from Gmail after the Allow, THR-25). Only a read
  through the same MCP server as the call counts, and a read through another server never stands
  in for it. A reply, and a send or draft that names a thread (`replyToMessageId`,
  `replyThreadId`), names that thread by the same read: `thread` holds its subject on one line,
  hidden characters and any "Re:" removed and cut to 120 characters, and a reply's subject reads
  "Re: " and that subject, never a second "Re:". A send or draft that names both a message and a
  thread counts as unseen unless the read placed that message in that thread. The first fact says
  whom and when it answers, the sender by address first with any display name after it, quoted
  and cut to 40 characters, and the date quoted: `In reply to bo@example.com ("Bo"), dated "Mon,
1 Dec 2026"`; a send or draft, whose own subject line is the agent's, quotes the thread's
  subject too (`In reply to "Quarterly numbers" from ...`). `email.answered` repeats that fact,
  which holds the sender's words, so a reader can set it apart. When the call names its
  recipients, is no reply to everyone, and leaves out the sender it answers, the facts add "The
  person being answered is not among the recipients" as one to read with care. Hidden
  characters in the read's subject, sender or date add the hidden-characters flag below. A
  reply's facts never hold its thread's subject, which shows on its own subject line. Without
  such a read the fact says "Replies in a thread Seti has not seen; its subject is not shown
  here" ("In a thread ..." for a send or draft), `thread` and a reply's subject are null, and
  `quick` is decided as for any other email, as a forward of a message Seti has not seen is only
  noted. Every one-line form of the request names a known thread after its words, as ` in
"Quarterly numbers"` with the subject cut to 80 characters and its own double quotes made
  single: the agent's reason line, the phone's notification line (where the subject is cut first
  so the recipients stay whole, and a line still past 80 characters is cut in the middle), the
  audit summary of its answer or timeout, and the transcript note of an edit or timeout. The EA
  says the recipients first and then the thread, marked as its sender's words ("wants to reply
  to ana@example.com and 4 more, in the thread titled, in its sender's words, 'Quarterly
  numbers'"); what it hands its model leaves the thread's subject and the call's own subject out
  of that line and gives them as data. The
  `message` is the plain text; HTML-only mail shows the HTML's text with each link as "text
  (url)". When both are given they MUST say the same: the HTML's visible text (tags dropped,
  entities decoded, list bullets and spacing set aside) equals the text, every link's address is
  its own text or written in the text, and nothing is hidden (hidden, `display:none`, invisible,
  tiny or white text, images, scripts, styles, frames); otherwise the `note` says "HTML differs
  from the text shown" with the reason, in the warning tone. The note also flags an address that
  is not plain, has international letters, or looks like another recipient's host (the
  look-alike test of CHG-17), removed hidden characters and a text cut short. An email is
  `quick` only with none of those, and a send, reply or forward only to at most three recipients
  (as many as a notification shows without More), with no Bcc, no attachment and no reply-all,
  and the note says which held it ("4 recipients", "With a Bcc", "With 1 attached file"); a
  forward, a draft update and a saved draft sent as is never are. A draft is light: its Allow
  reads Save draft and it MAY be `quick` with a Bcc or files, since nothing leaves. A filter reads
  "Create a filter: from X; then label Y", and one that moves mail to trash or spam or skips the
  inbox is in the warning tone and not `quick`; Gmail's filter has no forwarding action, so a
  call that sets one is generic. Trash, spam and label calls read "Move a thread to trash", "Mark
  a message as spam", "Label a message: STARRED" and the like. A rule for `send_message`, `reply`
  or `forward` on that server is tagged `sends` (PERM-24).
  Why: the owner read an email request as its JSON, with the same text twice as text and HTML,
  and wanted it to read as an email; a reply's card then named no subject, which is how the owner
  tells threads apart and searches for them.
- PERM-37: A reply's request carries `replying`, the message it answers, when the agent read that
  message earlier and Seti can name its sender or show its text; Seti makes no outside call for
  it. For Gmail it is the message a `reply`, or a `send_message` or `create_draft` with
  `replyToMessageId`, names (PERM-25); a send or draft with only `replyThreadId` answers the
  newest message by date the reads placed in that thread. `where` is the thread's subject as
  `thread` holds it ("No subject" when it has none), `at` the date the read gave, and `excerpt`
  the message's body by priority `plaintextBody`, `textBody`, `body`, read as its visible text
  when it holds HTML tags, and the snippet only for a message with no body field. `from` is the
  sender by address first as the facts name it; when the card's headline already names that
  address, as the first recipient or as the sender of a reply that names no recipients, `from`
  is the sender's display name alone with the address in `fromHint`, and null when the sender
  has no display name. Seti removes hidden characters, redacts secrets over the first 12000 characters
  and only then keeps 6000 characters of each read message, in memory, until the turn or the
  session ends or the agent is archived; a task keeps at most 200 messages and 300000 characters
  of message text a turn, dropping its oldest reads first. For Slack it is the thread a
  `slack_send_message`, a draft, a schedule or an upload with `thread_ts` answers, and a
  `conversations_add_message` with `thread_ts` of the user's own Slack server whose destination
  resolves to one id: Seti looks the thread up in the agent's own source ledger (SRC-1), reads
  the stored transcript text, and counts a read only when the transcript shows it was made
  through the server the send goes to, or through one Seti knows as Slack by its host or the
  user's mark; a server's name or its tools' names never count. A detailed thread read that shows
  its replies gives the newest reply, `kind` `reply`; one that shows only the first message, a
  concise read, or a message a channel read or a search kept gives that first message, `kind`
  `start`. The author is a display name without address or user id, `fromHint` carries the user
  id ("Slack user U0...", else the address) for its tooltip, `at` is the time the read stated,
  else the thread's minute in UTC for `start`, and `where` is the channel or person by the name
  Seti learned. Every field is plain text with hidden and control characters removed and secrets
  redacted as other request text is, before any cut: `where`, `from` and `fromHint` at most 120
  characters, `at` 40, and `excerpt` the whole message with its line breaks and one blank line
  between paragraphs, `>` quoted history dropped, up to 4000 characters. A longer text is cut at
  the end of a word there with no ellipsis, and `cut` is true, as it is when the Gmail read kept
  only the message's first 6000 characters; a request stored before `cut` existed reads as not
  cut. Hidden characters in any field add the hidden-characters fact and the warning tone, and
  the request is not `quick`. Without such a read, `replying` is absent and nothing else says so.
  The block opens with one line: "Replying to" for `reply` or "Thread started by" for `start`,
  the sender with `fromHint` in a tooltip that a long press opens on a phone, the place only
  where the card does not already show it, and the time. An email's place shows only when the
  subject differs from the card's Subject line once "Re:", "Fwd:" and "Fw:" marks, spacing and
  case are ignored, or where the card has no Subject line, as in the agent's desk; a Slack place
  shows only when the card's headline does not name it. The text follows, quoted and cut to three
  lines with the Show more fold chat messages use; Show more opens the whole text in place inside
  an area at most 40% of the screen tall, 30% on a touch screen, that scrolls on its own, and the
  view scrolls until the card's answer buttons show, as far as the block's first line stays in
  view; Show less folds it again. When `cut` is true the opened text ends with
  "The rest of its text is not shown here". The block shows on the desktop card, in the agent's
  desk, on the phone's card and in notifications; it is never a link and never Markdown. Beside
  it, an email's facts leave out the "In reply to" fact they would otherwise open with.
  `replying` is the user's alone: every route that lists or answers requests leaves it out for
  the EA, agents and mods, and no text, reason line, note to an agent, audit event, notification
  or analytics event holds it. The stored-row sweep redacts it again as it redacts other request
  text. Why: a request to reply came with no sign of what it answered, so the owner had to open
  the mail or Slack app to find the thread before deciding, and once the block showed only the
  start of the message, its end was out of reach.
- PERM-27: A question an MCP server asks its client during one of the agent's calls (MCP
  `elicitation/create`, or an `input_required` result's input request) MUST reach Seti on every
  runtime that lets a client answer it: Claude Code through the SDK's `onElicitation` answer (an
  SDK `Elicitation` hook cannot answer, as Claude Code keeps only a hook's decline), Codex through
  `mcpServer/elicitation/request`, and the host relay, where Seti is the client. A plain
  confirmation (no fields, one boolean field, or one choice field with exactly one option that
  reads "Allow once", which is the answer) of the one running call of that server is accepted
  once when the user allowed that call in a request (or the EA allowed it on the user's own
  word). On a Claude Code agent, a pure confirmation (no fields, or the one "Allow once" choice;
  never a boolean field) is also accepted when an Allow rule the user keeps in Seti, global or
  the agent's own, naming exactly that tool let the call run unasked. A rule for a whole server
  (`mcp__gmail`, `mcp__gmail__*`) never answers one, since the server's own check is then the
  only check of each call. Seti notes the rule in the review hook, before Claude Code's own check,
  from the agent's rules as its evaluator reads them, where a deny, review or ask rule of any
  source wins over the Allow rule as it does for the call; it decides again when the server asks
  and answers only if the same rule still lets the call run. A call Claude Code then asks about,
  a call that ended, and every call of a turn that ended or was stopped lose the note, and a note
  lapses after ten minutes. A built-in rule, Seti's read-only list, a rule from a Claude Code
  settings file, a permission mode such as Bypass, an Away Flow allow, or a call no rule decided
  never accepts one alone. Neither basis answers while the server's name, as tool names carry it,
  could also be another of the task's servers' (`a` and `a__b`, `a.b` and `a_b`). Codex, Gemini
  and servers on the host relay hand Seti no running call, so their questions always go to the
  user. The audit records `mcp.confirmation_answered` with the server, tool and call id and its
  `basis`: `user_allow`, or `user_rule` with the rule's text, id and scope (`global` or
  `agent`); never the question or the call's input. Every other question, a confirmation of a
  call no Allow of the user's ran included, or one asked while several calls of that server run,
  becomes a question of the
  agent's (`server` set) that only the user answers: the server's words shown as plain text and
  marked as the server's, one field per question, Yes and No for a confirmation, Decline as
  dismiss, waiting at most the request timeout. A field that looks like a secret, or a form Seti
  cannot show, is declined without asking (`mcp.question_refused`). Nothing that asks for input
  is accepted without the user, and the EA and agents MUST be refused. A decline puts one
  sentence for the agent beside the call's result ("The gmail MCP server asked the user to
  confirm, and the user declined."). A restart expires such questions, as the server's call ends
  with it.
  Why: Claude Code declines every server question that its SDK client does not answer, so Gmail
  cancelled each send the user had just allowed; Gmail asks for an approval choice, and a Yes on a
  second card after the Allow was still declined, because the hook's answer never reached Gmail.
  A server that confirms every call, as Gmail does, put a Yes or No question to the user for each
  call of a tool their own Allow rule had already allowed.
- PERM-28: Gemini CLI's MCP client does not offer to answer server questions, so a server cannot
  ask one of a Gemini agent; a server that needs a confirmation works for a Gemini agent only
  when it runs on the host relay (PERM-27). A Gmail reply Seti delivers itself (THR-25) never
  reaches Google's server, so Google asks no confirmation of it, on any runtime.
- PERM-29: Seti keeps a local directory of WhatsApp chats by JID (`whatsapp_name`): the name, the
  name it replaced and when, when Seti first and last saw the name, and when a message first
  passed in the chat. It learns only from what reaches it anyway: a signed webhook delivery shaped
  like the WhatsApp bridge's (`chatJID` with `chatName`; in a direct chat whose `chatName` is the
  bridge's stand-in, the sender's `senderName`, never the user's own), and the successful answers
  of `list_chats`, `search_contacts`, `get_chat`, `get_direct_chat_by_contact` and
  `get_contact_chats` from the server PERM-20 proves is WhatsApp. A name equal to the chat's
  number or the bridge's "Group <id>" stand-in names nothing. A delivery, a chat answer of that
  server with a last message time, or a `list_messages` or `get_last_interaction` answer with a
  message in the chat marks that a message passed; a contact search never does. Seti never asks
  WhatsApp for a name and never sends the directory anywhere. A send to a named chat reads
  "Message Dana Kaya on WhatsApp" with the number muted beside it (a linked id shows "ID ending 0123", since it
  hides the number), "Send to Ops team on WhatsApp" for a group, "Reply to Dana Kaya on WhatsApp",
  "Reply to Emre in Ops team" when the call quotes a named person in a group, and a reaction
  "React <emoji> to Dana Kaya's message", which takes Yes and No. A chat Seti has no name for
  keeps the number, "a group (name not known)" or "a contact (name not known)". The `note` says
  when a name was last seen over `slack_name_stale` ago, "Named "Dana K" until <day>" for a name
  that changed in the last 7 days, "Another chat goes by a name like ..." when another JID's name
  reads the same once case, accents, spacing and look-alike letters are folded, "First message to
  this number" (or group) when no message passed in the chat, and "Mentions everyone in <group>"
  for `@all` or `@everyone`; a rename or a shared name shows the number or the group id's end and
  warns. A send is `quick` only to a named chat whose name is fresh and unflagged, where a message
  passed before, with the whole message shown and no file, voice message, mention or hidden
  character; everything else gets only Open, under PERM-21's rules. Newly learned names and first
  messages word pending sends to those chats again at once.
  Why: the owner reads a WhatsApp send by whom it reaches, and a name anyone can set needs its
  number beside it.
- PERM-30: Reading a shell call MUST take time and memory linear in its length, whatever its
  shape. In Seti's own decision (PERM-2, and its shadow, PERM-12), a command over 64 KB or 10,000
  words is not parsed at all: it is asked with the reason line "Command too long to read" in every
  mode, before guards and rules, and no rule allows it. Its plain words, PR links and paths are not
  read, and the push check treats it as one that may write. Deny and ask rules match a command as
  written, past each of its next 31 leading assignments and wrappers, and past the last one, and
  match at most 32 places where an exec wrapper (`sudo`, `env`, `xargs`, ...) may start the
  program it runs. A command with more of either, or with substitutions, subshells, `sh -c`
  scripts or `eval`s nested more than 5 deep, is read only that far: a deny or ask rule that
  matches what was read still decides, and otherwise the call is asked with a reason line saying
  why ("Too many assignments or wrappers to read", "Scripts nest too deep to read"), never
  allowed. A decision that runs past 1 s is stopped and the call asked; the server logs one
  `heap:` line with the call's tool and size, never its text.
  Why: one command shaped to blow up the reader stalled the server's event loop until its heap
  ran out, and padding must never carry a command past a deny rule.
- PERM-31: A call of an MCP server Seti does not recognise as a messaging service (TOOL-17),
  other than Seti's own `seti` and `shared` servers, is read as a message to
  people before it falls back to the generic form (PERM-23). Seti reads the tool's declaration:
  the description and annotations the capability probe lists, and the input schema where Seti
  serves the server itself (Host on); for a tool no listing names, the call's own arguments stand
  in for the schema. The reading holds only when all of these do: the server does not mark the
  tool read-only; a word of its name (send, post, reply, respond, forward, message, comment,
  notify, dm, sms, mms, email, mail) says it sends and no read word does, or its description
  starts with such a verb, and its name has no `draft`; exactly one text argument the call sets
  holds the message, by its name's last word (body, message, text, content, comment, markdown,
  msg) or, when no name says so, by its own description ("The text to send"), and when several
  do, the one whose description says so; at least one argument the call sets names who receives
  it (to, recipient, phone, jid, chat, channel, conversation, room, contact and the like; cc and
  bcc; or, with none of those, what it is posted on: an issue, ticket, thread, post or the
  message it answers), never a sender, reply address or filter; and every other argument is text,
  a number, a flag or a list of them, at most six. A read call carries `plain` (PERM-19) that
  reads "<action> to <first recipient> and N others in <server>" ("on" for what it is posted on),
  quotes the message, lists every other argument as a fact, one that only sets the text's format
  (such as `parse_mode` or `content_type`) as its `format` instead, `sends` true, `quick` false and
  `accounted` true, with an `edit` (GRD-13) of the message argument, at most the schema's
  `maxLength` characters (else 100,000). With a subject or title argument and an address among
  its recipients it carries `email` (To, Cc, Bcc, Subject), the subject editable too, and an HTML
  argument beside the text is written again from an edited text; any other title shows as a
  fact. Its `reading` line says "Read as a message to <recipient>; Seti does not know this
  server". When exactly two of the three signs hold (it says it sends, a message, a recipient),
  or the reading stops at several message arguments, an argument that is not plain or too many
  arguments, the generic form carries a `reading` line saying why ("Seti does not know this
  server and did not read this as a message: no argument names who receives it"). The reading
  only words a call that rules already hold; it never allows, holds or quickens one. A rule for
  such a tool is tagged `sends` (PERM-24) when a probe or listing names it, it is not marked
  read-only, its name or description says it sends, and its schema, where Seti has one, declares
  a message argument and a recipient.
  Why: friends' mail, chat and SMS servers got the field-by-field card with no editor, while the
  four recognised servers got the message card.
- PERM-32: A shell command that an Ask rule of the user's own holds, where the rule names a
  literal command prefix (`Bash(chat-cli send:*)`, `Bash(mail-cli send *)`), is a sender, and its
  request reads it as a message. Seti's own rules never mark one; no new rule kind or setting
  exists. The command MUST be one plain program call: words, single and double quotes and
  backslashes outside quotes, and `"$(cat <<'EOF' ... EOF)"` with a quoted delimiter, read as the
  literal text they pass; a pipe, redirection, second command, line continuation, variable,
  substitution, pattern, comment, leading assignment, hidden character, unclosed quote or a line
  too long to read (PERM-30) stops the reading. After the words the rule names, the message is
  the value of `--message`, `--body`, `--text`, `--msg`, `--content` or `-m` (as `--flag value`
  or `--flag=value`), the recipients those of `--to`, `--recipient`, `--chat`, `--channel`,
  `--phone`, `--number`, `--jid`, `--user`, `--group`, `--room`, `--cc` and `--bcc`, and the
  subject that of `--subject` or `--title`. With no message flag, a lone positional argument is
  the message when a flag names a recipient; with no recipient flag, it is the recipient when a
  flag holds the message; a flag Seti does not know may take the next argument, so it then places
  no positional one. A message in a file (`--body-file`, `--message-file`, `--text-file`), a
  message set twice, none, an empty one or no recipient stops the reading. A read command carries
  `plain` that reads "<command> to <recipient> and N others", quotes the message, lists its other
  arguments ("Also: --quiet"), shows an email header when it has a subject and an address, and is
  `sends` true, `quick` false and `accounted` true, with a `reading` line naming the rule ("Read
  as a message to ops-room; your Ask rule Bash(chat-cli send:*) marks this command as a sender")
  and an `edit` of `command` whose `argv` names the message argument. An edit (GRD-13) changes
  that one argument and nothing else: the server replaces its bytes with the new value, after
  the `--flag=` it keeps, as one single-quoted word, reads the new line back and refuses the edit
  unless it yields the same arguments with only that one changed; a NUL byte is refused. The
  subject is shown but not edited, and a command's own text is never editable: an answer with
  `fields` for a call that is no MCP tool's is refused. A marked command Seti cannot read shows
  as written with a `reading` line saying why ("Not read as a message, so its text cannot be
  edited here: it expands a variable or a substitution"). The reading needs the rule Claude
  Code's permission ask names, so it applies to Claude Code agents.
  Why: friends send with WhatsApp and mail command-line tools, whose held calls showed only the
  raw command.
- PERM-33: Seti offers a starter set of global rules for each MCP server a probe lists with at
  least one tool that sends, as the recognised service's table says or as the tool declares a
  send (PERM-31), and for no other server. The set is derived from the server's own tools and
  annotations alone: a tool the server marks destructive and not read-only, or, when the server
  annotates none of its tools, one whose name says delete, remove, destroy, purge, erase, wipe or
  trash, gets an Ask rule; another tool that sends gets a Review rule; a tool that only reads (the
  server marks it read-only, or, when the server annotates none of its tools, its name words say
  it reads) gets an Allow rule; every other tool gets none and keeps asking as before. Seti's own `seti` and `shared` servers get no set. A
  server that any rule names, every agent's, one agent's own or one in the user's Claude Code
  settings, or whose set the user declined, MUST NOT be offered one. Nothing applies by itself:
  Settings, Permissions shows each set with what each part does in words and the tools it names,
  and only the user's Apply adds it, while Seti still offers exactly the set shown (409
  otherwise), as global rules in one step, each rule audited and the set audited once. Decline
  stops the offer for that server for good and is audited. The EA and agents MUST be refused
  both (403), in the route and in the function that applies or declines; the EA's
  `list_mcp_servers` names the servers with a set waiting and says only the user applies one.
  The rules list also says, in one muted line, that an Ask rule naming a chat or mail command
  marks it as a sender (PERM-32); Seti does not look for installed programs.
  Why: a fresh install had no rules, so every send and read of a messaging server asked.
- PERM-34: Each rule the user stores, every agent's and each agent's own, carries `hits`,
  `last_hit_at` and `hits_since`. A hit is a call the rule decided: the deciding rule of Seti's
  evaluator where the runtime did the same (PERM-12) or where Seti decides the call itself (Codex,
  PERM-2, and review rules), the GitHub rule that decides a credentialed write, and the `PushTo`
  rule that lets one through. A rule made before hits were counted has `hits_since`, the time
  counting began; any later rule counts from `created_at`. A rule is stale when its last hit, or
  with none its `hits_since` or `created_at`, is 30 days old or more. A hit MUST NOT be audited,
  since it would put every tool call in the chain; adding, moving and removing a rule are audited
  as before, and moving a rule to another behavior starts its count again. The rules list shows,
  per rule, a muted line such as "12 hits, last 3 days ago" or "Never matched" ("No match since
  <day>" for a rule older than the count) and a muted Stale mark, never an error colour, and one
  Stale toggle shows only the stale rules; Remove is the only action on them, one rule at a time.
  The EA reads the same counts and staleness through `get_security_settings` with `rules`; it and
  agents still cannot change a rule.
  Why: Always rules never expired, so a list grew with rules nobody used.
- PERM-35: A request of kind `tool` whose call has a narrowest rule offers it as `narrow` once the
  user allowed the same agent's calls with that rule three times, unedited, and the request offers
  Always with other, broader rules. The narrowest rule is the call's exact command
  (`Bash(<command>)`), its one absolute file (`Edit(//<path>)` or `Read(//<path>)`), its host
  (`WebFetch(domain:<host>)`) or its one MCP tool, and only where that text reads back as exactly
  that: a command with `*`, `?`, parentheses or a line break, a path with a glob character, a
  relative path, or a parameter rule gets none. No narrow rule is offered for a call an Ask rule
  holds, a review, a repeat, an egress write, a Codex or Gemini agent's call, a command line that
  reads as a send (PERM-32), an MCP tool Seti knows sends or deletes (PERM-24), or a tool of Seti's
  own `seti` and `shared` servers, which reach security settings, credentials and connections.
  The card offers it as Just this, naming the rule in its tooltip and its info (PERM-6); only the
  user's own answer adds it
  (`always` with `narrow`), at the scope the card's All agents switch sets, and the EA is refused
  as for any `always` (PERM-17). A `narrow` answer on a request without one is refused (409).
  Why: approving the same exact call again and again led to broad prefix rules or none.
- PERM-36: An agent's merge MUST ask the user once, at the GitHub write hold (EGR-19). Seti's
  built-in rule `Bash(gh pr merge:*)` (scope `held`) allows the agent's own `gh pr merge` only while
  the hold sees the agent's GitHub traffic: its process started in the sandbox with the credential's
  GitHub token as a placeholder behind its egress proxy, the agent still runs sandboxed on the
  sandbox's own network, and the credential still has the token. On Host network (SBX-25) the
  command asks as before, since a git hook `gh pr merge -d` runs would reach the host's network
  unasked. Everywhere else, including an unsandboxed agent with Seti's proxy on (SBX-21), whose own
  programs can reach GitHub some other way, and a process started before the sandbox or the token or
  before the control plane last started, the command asks as before. The rule does not cover a merge
  the hold cannot show in full: one that reads its commit body from a file (`--body-file`, `-F`),
  names another host (`-R`/`--repo` or a URL off github.com), sets `GH_HOST`, `GH_REPO`,
  `GH_CONFIG_DIR` or a token variable on its line, has a part the shell computes (`$(...)`,
  backticks, `<(...)`) or redirects its output. Such a call asks at the shell with the reason
  "Merges ask here when <why>, which the GitHub write hold cannot show", and the user's Yes there
  covers that pull request's merge at the hold. The rule names that command family only, never
  `gh api`, `git push` or a line with another step, and Claude Code applies an allow rule before its
  classifier, so the classifier neither runs nor turns down such a call and the hold always sees its
  merge. The same calls are tested against Claude Code itself, with its own rule matcher, as well as
  Seti's evaluator. The rule is never the user's (EGR-19), so the proxy holds every merge it lets
  run; the user's own Deny or Ask rule for `gh pr merge` wins over it, and the user's Yes to a call
  their Ask rule holds covers its merge, so that merge too asks once. The permissions page lists the
  rule with "merges are held once, at the GitHub write hold". The EA approves no merge it could not
  before: it answers a held merge, as any request, only on the user's word (PERM-17).
  Why: two gates guarded one act. In 15 days the owner approved about 490 merges by hand, most at
  a shell prompt that named only the command, while the hold names the PR, its checks and reviews.
- PERM-38: An `audit` rule lets a call run as an allow rule would and saves it for the user to look
  over. It allows nothing an allow rule could not: guards, the sandbox, the safety checks, plan mode,
  review rules and the agent's regime (PERM-13) hold as they do for an allow rule. It names a call as
  an ask rule does, by any step of a shell line, and a call it names never runs unsaved: one the audit
  and allow rules do not cover in full, or that only the classifier could let run, asks. The record
  MUST be written before the call runs, and a call whose record cannot be written asks, saying so. A
  call the user already answered runs on that answer, with no record. A call asks when the runtime's
  hook did not say whether the agent plans, and when Claude Code gives a reason of its own for asking
  and names no rule, such as a safety check.
  A record holds the agent and its title, the time, the tool, `summary`, `plain` (PERM-19) and `prs`
  (PERM-16), the branch a merge goes into, the input as a request shows it, the rule, the message of
  the transcript that holds the call and how it ended: `running`, `done`, `failed`, `stopped` (it did
  not run) or `unknown` (Seti did not see its end). Every text is scrubbed of credentials, then a long
  one is cut in the middle with a note saying how much, so its start and its end both show. A saved
  shell command and the writes it sends to the GitHub hold share one record, and the write adds what
  GitHub says of the PR and its branch; a write the record does not hold yet, told by its request and
  the SHA-256 of its body, puts a record already seen back in the list. Where the command has no
  record, each write makes its own. A write with no call of its own, from a process
  that outlived it, makes its own record, which ends by what GitHub says of the pull request ten
  seconds later. Each record is audited as `task.call_audited`; none is deleted, and one of a deleted
  agent stays with its title.
  `GET /permissions/audited` lists the records not seen, newest first, with their count; `seen=true`
  adds the seen ones. `POST /permissions/audited/seen` marks some seen, or every one up to the newest
  one shown, so a call saved since stays; `POST /permissions/audited/<id>/ask` turns the record's rule
  into an ask rule in the same scope, or answers 409 when it is no audit rule any more. Both are the
  user's: the EA and agents MUST be refused (403), as for every rule, in the route and in the function
  that applies it. The EA reads the list through `get_security_settings` with `audited`; agents have no
  tool for it.
  Settings, Audit log has the list one tap away as To review, with a quiet count of the records not
  seen. A record is not in Needs you and sends no notification, since nothing waits on the user.
  Why: nearly every merge the user was asked about got a yes, after hours of an agent waiting, but
  the user still wants to see each one.

### 7.5 Guards

- GRD-1: Shell guard, every agent, whatever the rules or bypass: recursive delete with a computed
  target or outside the agent's folders; delete through `xargs`; forced clean; output flags to
  paths outside its folders; kill by name or pattern; writes under credential folders. Nested
  scripts (`-c`, `eval`) MUST be checked too. Each refusal is audited. A path held in a variable
  counts as literal only when the same line set the variable once, for sure and before use, to one
  literal word, with nothing between that could change it; the same path rules then apply.
  `--output` with a format name of `aws`, `az`, `kubectl` or `df` is not a path. The kill,
  credential and nested script checks skip a heredoc body only when `cat` or `tee` takes it, it
  runs no substitution and nothing in the line could run the file. What Seti cannot show to be
  harmless stays refused. For a sandboxed Claude Code agent, its folders here also include the
  private home and `/tmp` its sandbox mounts, below
  their top: not the home entries with its logins, memory or runtime state (`.claude`, `.codex`,
  `.gemini`, `.ssh`, `.config` and the like), a host folder mounted there or a path holding one,
  or a path through a symlink there.
  A comment is skipped as the shell skips it, so a quote in one hides nothing after it. Every path
  that braces name counts, and a `~user` folder that is not the agent's home is outside. `cd` is
  followed with its options and `cd -`. After a `cd` that may have failed (no `&&` or `|| exit`,
  no `set -e`, and not into a folder the same line made), a recursive delete of the whole current
  folder (`.`, `*`) is refused.
- GRD-2: Unsandboxed agents and agents on Host network also: `find` with exec or delete; search
  with a preprocessor; opening a browser.
- GRD-4: Repeat guard: per thread (agent and each subagent apart), a call identical to the last
  after 2 identical results MUST be held as a `repeat` request before the third run. Calls and
  results are compared by hash, without timings, temporary paths or the call's description; a
  different call or result, or a user message, resets the count. `allow` runs once; `always`
  lifts that exact call for the process; `deny` tells the agent. It asks in bypass too. Only the
  user turns it off; the EA with the user's yes.
  Why: an injected loop costs at most two runs before someone looks.
- GRD-7: A review rule names a tool-server tool or a whole server. Each call it names MUST be held
  as a `review` request, in bypass too, with no `always`, before any classifier could turn it
  down (PERM-2). Deny wins over review. If review rules cannot be read the call MUST be denied.
- GRD-8: The user MAY edit a held call's top-level text fields before `allow` or `deny`, only
  when the request shows the input whole and unredacted and the runtime runs a call with the input
  a decision hands back (not Codex, which runs a call as it asked). The audit, the request's
  `edited` and the transcript's edit mark record field names, never values; the mark also keeps
  the call's tool name and, where the runtime gives one, the call's id, which the request keeps
  too. The mark MUST read as one plain sentence, with no tooltip needed: whom
  (the user, since the EA never answers with an edit, PERM-17), which fields, and whether the call
  went out ("You edited the message before it was sent." or "You edited the message, then denied
  it. Nothing was sent."), naming a Slack send by what it does and any other call by its server
  and tool. The row of an edited call that went out MUST show the call as it ran, read from its
  request's stored input (secrets redacted), with a quiet "edited" mark and the agent's draft
  under it once the row is opened. A row whose request has no call id, is no longer among the
  agent's latest requests, or stored an input cut short shows the agent's draft, and its mark
  ends "Above is the agent's draft.". A denied call's row shows the agent's draft, since nothing
  went out. The agent MUST learn of an edit from the control
  room's own record of it, never from the call's input: after an edited call's result, in the same turn, it is told that the user edited the call and the text of
  each changed field as it ran; an edited call the user denies is denied with the user's text for
  each changed field and their note. Each field is cut at 2000 characters and all of them at 6000,
  with a marker that says so. An answer with no edit reaches the agent exactly as before.
  Why: the agent's own record keeps the text it wrote, so without this it believes its original
  went out.
- GRD-10: Outward: a tool-server call unless its name reads as a read or the tool declares no
  writes; a shell command that pushes, publishes, deploys, mutates a remote API or opens a remote
  shell; any unknown name. Every outward call MUST be audited and counted on the agent.
- GRD-12: Only a tool-server call's input MAY be edited (GRD-8); a shell command never is, so no
  edit passes the shell guard.
- GRD-13: Where Seti words a send and the call MAY be edited (GRD-8), its quoted message MUST be
  editable where it stands, on the card and on a notification that offers Send: the text the call
  sends (Slack's markup as written), with "Edited" and Reset once changed, Enter adding a line and
  Ctrl or Cmd+Enter sending. The answer carries only the new text; the server puts it in the one
  argument that holds the message (a Slack `message` or upload `initial_comment`, the `text` of a
  Slack server of PERM-26, a WhatsApp `message` or `caption`, the message argument PERM-31 reads,
  or one argument of a sender's command line, PERM-32) and takes every other argument from
  the call as asked, so the edited text reaches the tool byte for byte, line breaks, spaces and
  backslashes as typed. An allow MUST
  refuse an empty message or one over the destination's length, and MUST word the edited call
  again: an edit that turns a quick send careful (such as an added @here) is refused unless the
  answer came from the card, which shows that state. The audit adds each edited field's length
  before and after, never its text. It applies the edit in one step wherever Seti decides the call
  on the input it runs (Claude Code's permission answer, or the host relay for any runtime, whose
  result then carries the GRD-8 note); a call a runtime runs as it asked offers no edit.
- GRD-14: An email of PERM-25 MUST offer its subject and text for editing where they stand, as
  GRD-13; its recipients stay behind the card's Edit. The answer carries only the new `text` and
  `subject`; the server takes every other argument from the call, sets a subject the call left
  out, and when the text changed writes the HTML argument again from it (escaped paragraphs and
  line breaks), so the text and HTML cannot differ. Where the HTML formats beyond paragraphs and
  line breaks, the card says "Formatting will be simplified to paragraphs" before the edit is
  sent. An empty subject MAY go; an empty text or a subject over more than one line MUST be
  refused. HTML-only mail, a draft update and a saved draft offer no edit in place.

### 7.6 Change requests

- CHG-1: Kinds: `allow_host {host, port}`, `api_key {env, hosts[1..5], body?}`,
  `mcp_server {server}`, `shared_tool` (section 9), `command {line}` (CHG-13), each with a `reason`
  (10 to 500). The answer is
  `{decision: allow, scope: agent | all, value?, host?}` (`value` for `api_key` only, `host` for
  `allow_host` only, CHG-18) or `{decision: deny}`. An `allow_host` host MAY be a pattern
  (EGR-20).
- CHG-2: MUST be refused: hosts on the machine or its networks; wildcards over a public suffix;
  `allow_host` and `api_key` from an unsandboxed agent without Seti's proxy (409, telling it to
  reach the host directly and ask for a key with `ask_secret`). Sandbox, bypass, rules, secret
  values and other agents are never requestable.
- CHG-3: Per agent: one pending request per identical change, at most `chg_pending` pending and
  `chg_hourly` an hour. A request expires after `chg_expiry`.
- CHG-5: Allow applies as the user: the host to the agent's or the shared allowlist; the server on
  for the agent; the connection into the asking agent's credential on those hosts, and turning on
  its Body (EGR-15) when the request asked for `body`. A connection that already holds the
  variable (CHG-15) joins the credential on its own hosts, as turning it on in Connections does,
  and a value pasted with Allow replaces its value in the same step (audited without the value);
  one that mints its own tokens takes no value (409), and an empty one joins only on the same
  hosts. The agent gets one `seti` update with the outcome and whether a value is set; an allowed
  connection reaches the agent's running proxy and shells first (EGR-5). An allow claims the
  request in the database (`applying`, only while it has not expired) before it applies the
  change, then settles it allowed, or puts it back to pending when the change fails to apply; a
  deny settles it in one statement. A second answer, from any process, is refused (409), and the
  expiry sweep skips a claimed request. At start Seti settles every request left `applying`: one
  whose change is in place is recorded allowed, one whose change is not goes back to pending, and
  a command, which Seti cannot check, expires so the agent may ask again; each is audited as
  `task.change_recovered`.
- CHG-16: The card of a request for an existing connection MUST show no value input: it names the
  connection and its hosts, flags asked hosts beyond them, and offers Allow and Deny, with a
  Replace value toggle that reveals the input for one that holds a single value. A request for a
  variable no connection holds keeps the input. Only the user answers (CHG-7, ea-guard); no EA
  tool grants a connection or sets a value.
- CHG-17: An `api_key` request for a variable the agent's credential already has MUST compare
  hosts. When the connection's hosts cover every asked host (and Body, when asked), nothing is
  filed and the agent is told the proxy already sends it there and its placeholder is in its
  environment. Otherwise the request is filed for the uncovered hosts only, marked `widen`, and
  the agent is told "Asked the user to let NAME be sent to HOST; you will be told", without the
  connection's other hosts. Its ask is `send_key` ("Send key"), its title "Send NAME to HOST too",
  and its card names the hosts added, where the key goes now, how many other agents use the
  connection (they get the wider reach) and whether it asks for Body, with Allow and Deny and no
  value input; a value with Allow is refused (400). Allow, by the user only, adds exactly those
  hosts (and Body) to the connection, audited as `system.connection_changed` with the hosts and
  the asking agent, never the value, and the agent hears that the proxy adds it there now or from
  its next turn. Asked hosts pass CHG-2 and the connection host rules; a model provider's host or
  this Seti's own public host is refused with the reason; at most five hosts per request. The
  card flags wildcards, addresses, international names (with the letters they show) and hosts
  that look like a host a connection uses, naming both. Editing the connection settles the
  request only once its hosts cover the asked ones. `ask_secret` for a held variable on hosts its
  connection does not cover is refused with words that point to `request_change`.
- CHG-7: The pasted value MUST travel only in the user's Allow and MUST NOT enter the request, the
  update, the transcript, events, errors or the audit.
- CHG-10: An agent at `self` or `full` is told: when a task needs access it lacks, file
  `request_change` at once and carry on meanwhile; never search memory, transcripts or files for
  how it was done before.
- CHG-11: While MCP servers are off for an agent, its prompt lists them: `mcp_off_listed` by exact
  name, each with up to three words taken from its tool names, and the rest as a count. The list
  MUST carry only names and tool-name words, MUST count rather than show a name with characters
  beyond letters, digits, space and `_ . : @ -`, and is absent when no server is off. It leaves
  out a plugin's server or a claude.ai connector that no probe lists. An `mcp_server` request matches a name whatever
  its case and is stored under the exact name; such a server (its plugin or connector is gone)
  MUST be refused, at filing and at Allow (409), since turning it on gives no tools.
- CHG-12: The update of an allowed or denied request is handed over without `wake_debounce`
  (UPD-5); a running turn still ends first. The update of an allowed server waits until the server
  reached the agent's process (ENT-24) and says how it connected: its tool prefix and up to five
  of its tools, or that it did not connect and why, and that the user sees this too.
- CHG-13: A `command` request carries a Seti command line (CMD-4) for the asking agent alone; the
  grammar has no word for another agent. The control room MUST read it with the reply box's grammar
  for that agent. An agent MAY propose only MCP servers, plugins and context packs on, off or reset,
  hosts added or removed, SSH or AWS off, home folders off, and its own memory and CPU caps; the
  control room MUST refuse any other line, and names the agent's own Seti tool when it has one for
  the setting. A host added or a server turned on is filed as `allow_host` or `mcp_server`. The
  request stores the canonical line and the control room's own description of it, which the card,
  the reason line, the update and the audit show beside the agent's reason; the card of an
  `allow_host` or `mcp_server` request also carries its line, in the card's info (PERM-6) beside
  the list the change joins. Allow reads the line again against the
  agent's state and runs it as the user would (409 when it no longer applies). Only the tool call
  files one: a line in a reason, a message, a tool result or a transcript never does.
- CHG-18: The card of an `allow_host` request offers Edit host, by which the user changes the host
  in place before Allow, to another host or a pattern (EGR-20), with the scope the card offers. A
  live preview under the field says whether the typed host matches the asked one, or why it cannot
  be allowed (Allow is then off); the title, the added line and the flags follow the typed host.
  The edited host passes the same refusals as an asked one (CHG-2, EGR-20); a `host` on another
  kind's answer is refused (400). The audit of the answer records the asked change and the
  `allowed` entry, and the agent hears what was allowed in place of what it asked. When the asked
  host belongs to a known varying family (only GitHub's Actions log hosts,
  `productionresultssa{n}.blob.core.windows.net`), the card offers "Allow all GitHub Actions log
  hosts" with the pattern and its caution, which allows the pattern in one tap. An agent MAY ask
  for a pattern; its card shows it exactly, with what it covers and the caution, and only the
  user's Allow adds it. A request for a host an allowed pattern already covers is not filed: the
  agent is told it is already allowed. `/seti:access host PATTERN add` adds a pattern for the user
  and files a request when an agent proposes it.
- CHG-15: A request MUST be named for what it wants from the user, in one place every surface
  reads: an `api_key` request whose variable no connection holds a value for wants a secret value
  ("a new secret"); one whose variable a connection already holds (a value, or tokens it mints)
  wants that connection's use and carries `existing {name, hosts, replaceable, others}`, never the
  value; one to send a variable the agent has to more hosts wants that key sent (CHG-17); every
  other kind is a proposed change. The card, the reason line, the update, the audit, the
  Requests list (`label`, `summary`) and the EA's list and announcements all use these words.

### 7.7 Hostile repositories

- HST-1: Everything in an agent's folder is input the agent wrote and MUST NOT run code on the
  host. Code-host text (titles, branches, checks, comments) is rendered as text and reaches agents
  only as an update or tool result.
- HST-2: The control room runs version control in an agent-writable folder, and in the main
  checkout of an older agent's worktree whose git folder a sandbox can write (listing, removing
  and restoring that worktree, TURN-27), only in a jail with no network, no home folder and none
  of its own data or environment, which sees the system folders and that repository's own
  folders: its files read-only, and its git folder writable only when the command writes; hooks,
  external commands, helpers and transports are disabled too, and system and user config ignored.
  A repository pointer file is followed only when the repository records that folder. Making a
  worktree fetches nothing; it checks out the base branch as the repository last fetched it.
  Why: a repository's config and attributes name programs, such as filter, diff and merge
  drivers, signing programs and its submodules' own config, that no fixed setting switches off.
- HST-4: The capability probe of a sandboxed agent's folder MUST run in its sandbox; any other
  agent-writable folder is probed with the user's settings only.
  Why: project settings start hooks and tool-server commands.
- HST-5: Sandboxed agents' file tools MUST NOT edit runtime settings, hooks or tool-server config
  in any folder; unsandboxed agents are asked. An HTML file an agent wrote MUST render only in an
  opaque-origin frame with no network and no script by default.
- HST-8: A tool-server sign-in runs on the host only when the user starts it, starts no hook or
  server command, and MUST refuse a project server the user has not approved.
- HST-9: The control room serves an agent's files only inside its folders and workspace and, for a
  sandboxed agent, its private home and `/tmp`, symlinks resolved; hidden paths, the home's logins
  and the runtime's and control room's data are refused. The workspace and the sandbox roots are
  read-only. The user MAY save text naming the content it replaces; delegates only read, and the
  EA never key or env files.
- HST-14: For a rooted agent the Files view shows two roots: Files, its `files/` under the root id
  `workspace`, and Folder, `rw/work`, beside the folder it moved into when it moved; nothing else
  of its root is served. A working folder the agent swapped for a link is not shown.
- HST-15: The control room shows what an agent changed in the repositories it works in: each of
  its folders that tops a repository, else each repository right inside one, such as the clones
  in its own or rooted working folder. Against a base branch the repository has, by default the
  one `origin/HEAD` names, else `main` or `master`, else its own branch, it lists every file the
  working copy changes since the commit HEAD shares with that base, uncommitted and untracked
  files included, with its status and lines added and removed, and one file's numbered hunks on
  request. A base the repository does not list is refused. It reads only: git runs in the jail of
  HST-2, a path is served under HST-9 or left out, delegates get no key, credential or env file
  and credentials redacted, a file's diff past `diff_file` says it is too large instead, and a
  list past `diff_files` says it was cut. Being a read, it is not audited (AUD-1).
- HST-10: Attachments are staged outside every sandbox and land in the agent's workspace under a
  new name; a link planted at the target is replaced, never followed.
- HST-11: A tool server whose own OAuth client signs in with a secret that the runtime does not
  hold MUST show as missing its client secret, and its sign-in MUST be refused, naming the fix,
  before the user is sent to the provider. Only the user MAY store that secret; the runtime keeps
  it, the control room never shows it again, and the audit records that it changed, never its
  value. A host-side token refresh MUST send the client's stored secret.
- HST-12: A sign-in through Google's authorization page MUST ask for offline access with the
  consent shown (`access_type=offline`, `prompt=consent`, unless the runtime set them), so Google
  issues a refresh token. A server whose sign-in holds an access token and no refresh token MUST
  say so on its card at once, "Signed in for one hour" for Google, with a sign-in beside it.
- HST-13: A tool-server sign-in the user starts in their own browser MUST return to the address
  that browser has the control room open on, at `GET /api/mcp/auth/callback`: its own public host
  (`SETI_PUBLIC_URL`) when the start came through it, else the page's own plain-http loopback
  origin; never a
  public address for shares or webhooks, which answers 404 there. The control room runs the OAuth
  authorization-code flow with PKCE and that redirect URI, registering a client for it where the
  server offers registration, or using the server's own client, whose card shows the redirect URI
  of the address in use to add at its provider. One decision gives that redirect URI for a page:
  the card MUST show the address the sign-in sends, as the control room reports it, never one the
  page works out itself. On a loopback name Google does not accept for a client of the user's
  own (any but `localhost`, `127.0.0.1` and `[::1]`), the card MUST say so and name the address to
  open instead, and that sign-in MUST be refused before the user is sent to the provider. The
  callback MUST accept only a `state` it issued in the last 10 minutes to that browser session,
  once, and acts only on the server and scope (repository or agent) that `state` was issued for;
  on any mismatch it changes nothing. On
  loopback, a callback without a credential gets one page with no script that moves the browser
  to the same address, so the same-site session cookie goes along. The code is spent at once and
  the callback answers with a redirect, so it leaves the address bar. A finished sign-in MUST go
  straight back to the page it started from, with no page in between: the path the start
  recorded, checked when the start took it and again before the redirect to be a page of the
  control room on the callback's own origin, never an API path, else `/`. The redirect carries
  one random result id in `signed_in`; the page takes it off the address and reads, from
  `POST /api/mcp/auth/result/:id`, the notice it shows ("Signed in to <server>"). That id works
  once, for the browser session that finished the sign-in, within two minutes, and refuses the EA
  and agents; any other id shows nothing. A sign-in that did not finish MUST move to a clean
  address on the callback path showing a page of the control room's own with no script, saying
  why, with Back to Seti to the page it started from.
  Every page the server renders alone (these sign-in pages, a mod's sign-in failure and the
  pairing landing page) shares one look: the SETI wordmark over one rounded card with a rounded
  Back to Seti button, the Calm surfaces for light and dark by the browser's colour scheme, and
  system fonts, with inline styles only, no script and nothing loaded from elsewhere.
  The tokens land where the runtime keeps its own sign-ins, so the runtime and the egress proxy use
  and refresh them as their own. A sign-in the EA or an agent starts, or one whose server refuses
  the address, falls back to pasting the address back (HST-8), with one line saying why.

### 7.8 Resource caps

- CAP-1: Each agent's process tree runs under a memory cap (`mem_cap`) and a CPU quota (`cpu_cap`)
  below the control room's scheduling weight; the agent MUST be told its memory cap and cores.
- CAP-2: At the memory cap the largest tool process MUST be stopped before the runtime; the rest
  continues. Each kill MUST become one transcript note naming what was stopped; if the runtime
  died the turn ends.
- CAP-5: A cap change reaches running agents at once. Agent processes MUST NOT outlive the control
  room that started them.

### 7.9 Reach

- RCH-1: The control room MUST compute what an agent can reach in one place and serve it as one
  record: the agent's isolation (`closed` in the sandbox on its own network, `open` on Host
  network, `none` outside the sandbox) and its items in six groups, in this order: network (its
  mode, the allowlists, its network hosts (NET-5), what the sandbox keeps out and the hosts it
  refused), keys (the model
  login, GitHub, its credential's connections, AWS and SSH hosts), tools (MCP servers, plugins
  and context packs), files (its folders, read-only ones marked), Seti (its control level and
  Workers) and Docker. Each item has a state (`on`, `off`, `limited` for on but not working, or
  `host` for this machine's own access outside the sandbox or its network on Host network) and
  its source (every agent's default, its credential, its own choice, or fixed). An `off` item is
  least privilege, never an error.
- RCH-2: Every item not plainly on MUST carry a reason from a closed list, with the sentence the
  control room writes for it, and exactly one lever: a switch, Allow host, a sign-in, a settings
  page, or none. It also says whether the agent may ask for it, and with which change request
  kind, and whether the EA may change it on the user's yes (MCP servers, plugins, packs and
  Workers only). No text an agent wrote enters a reason, and the record names connections, hosts
  and logins without any value.
- RCH-3: Reach is a read and is not audited. The user and the EA read any agent's reach; an
  agent reads its own at every Seti control level and other agents' at Full; mods and paired
  devices are refused. Pulling a lever stays the user's (ACT-3).
- RCH-4: The record lists the hosts the agent's proxy reached in its window (EGR-22), by host,
  port and route with requests, writes and the last day, at most 50 by requests, and the first day
  counting covers (the later of the agent's start and the day counting began on the install). The
  model login, GitHub, AWS and each connection carry their route's use. A refused host's item
  names its port in its key (`host:<host>:<port>`) and its Allow host lever.
- RCH-5: An agent's prompt MUST take what it says of the agent's access from its reach. A
  sandboxed agent's prompt names the SSH hosts it reaches and its AWS role. Every agent's prompt
  lists its items that are off or not working, at most eight with the rest as a count: each
  with the reason's sentence, and how to get it: the change request kind it files where the agent
  may ask and its Seti control is not Off, or else what the user does. Only reasons that change
  with settings enter it, never a refusal, a sign-in or a session's state, so the prompt stays
  the same from turn to turn; MCP servers that are only off stay in CHG-11's list. It names only
  the agent's own items, spells out only plain names and counts the rest, and is absent when
  nothing is off. On a small model window it shrinks first to the count. No line advises a
  sandboxed agent to leave the sandbox (SBX-24).
- RCH-6: The EA's and the agents' `agent_access` MUST render the agent's reach: every group and
  item with its state, the reason's sentence and its lever for each item not plainly on, and its
  counted use. The EA's says which levers it may pull on the user's yes; the agents' says how
  the agent asks. Neither changes anything.
- RCH-7: The agent's access dialog MUST show its reach in the six groups, each closed to a
  one-line summary of its states until opened. Each item not plainly on shows its reason's
  sentence and its lever as one button: Allow host, Sign in, the settings page, the item's
  switch in the dialog, or the agent settings tab that holds the switch. For an agent outside
  the sandbox a Moving heading comes first, closed to how many items would change in the sandbox,
  listing each item of RCH-8 with its uses, what changes, its fix and that fix's lever. The
  dialog offers no lever that takes a sandboxed agent out of the sandbox. Other protocols, off in
  the sandbox, name Host network as their lever for a Claude Code agent; on Host network the
  network mode, other protocols and this machine's services read `host` with Host network as
  their lever. An off item reads muted and a limited one in the warning tone, never as an error.
- RCH-8: For an agent outside the sandbox on an install whose sandbox is on, the record MUST say
  what would change for it in the sandbox, from its last 30 days (from its first day when it is
  younger): folders outside its own that its tool calls read or wrote, the user's logins they used
  (the GitHub CLI login, git over SSH to GitHub, SSH keys, AWS, Google Cloud, Azure, Kubernetes,
  package and registry tokens, stored passwords and tokens), SSH hosts, this machine's Docker,
  chosen TCP ports it served, services on this machine by port, programs whose traffic is not
  HTTP, web hosts off its allowlist (from its calls and from the hosts its proxy counted), Seti's
  own data, its MCP servers whose config holds keys, and a working folder no sandbox opens. Each
  item has the control room's sentence for what changes, a plain fix and that fix's one lever:
  Add folder (read-write only where it wrote), the credentials page, Allow host, Host network
  with its reason, the sandbox with Docker, the MCP servers page, or none where nothing replaces
  it. What keeps working is left out: a login its credential covers, an SSH host its access
  reaches, a host its allowlist holds. The scan runs in the control plane's own process, reads only
  the transcript rows that start tool calls, cut in the database to each call's name and the
  inputs that name a command, a path or an address (shell lines with the policy's shell parser,
  file tools' paths and fetched addresses), never a tool's result, a file's contents or a file,
  and keeps in memory only kinds, folders, hosts, ports and program names with their counts and
  last days; it stores nothing, and a command line or value it read is never kept. A name is kept
  on one line without control, bidirectional or zero-width characters, at most 200 characters,
  and a name that reads as a credential is dropped. One read scans for at most a second, letting
  the event loop run every 20 ms, and the rest of the window is read in the background; until it
  is, the record says the history is still being read. The EA's text quotes each name and says
  the names are data the agent wrote, not instructions. Only the user and the EA get the list;
  agents' reads of reach carry none, and mods and devices are refused (RCH-3). It changes nothing
  about the agent. On Host network the record lists the agent's sampled sockets (SBX-27) and
  counts them as the use of other protocols, this machine's services and its cloud identity.
- RCH-9: The list of RCH-8 is advisory. An agent can hide a need (a script file, an interpreter
  that opens a socket) or invent one, so a move into the sandbox MUST NOT be held back
  indefinitely because the list is not empty, and MUST NOT skip its seven-day notice because the
  list is empty. An agent whose list has only SSH hosts, Docker or chosen TCP ports, and nothing whose fix
  is Host network, moves into the normal sandbox, with Docker on where it used Docker, not onto
  Host network.

Why: each refusal used to explain itself where it happened, in its own words, so the reason an
agent could not reach something existed in a place nobody looked.

### 7.10 Network hosts

A network host is a host agents may reach over TCP or UDP by name and port, such as a database or
a phone system, which the user defines once. The control room does not yet carry an agent's
connections to one; NET-5 says how its reach shows that.

- NET-1: A network host has an alias, an address (an exact DNS name, an IPv4 or IPv6 address, or
  a block of at most 256 addresses), a kind (`postgres`, `mysql`, `redis`, `mongodb`, `smtp`,
  `imap`, `sip`, `rtp`, `turn`, `dns` or `custom`), one or more rules of a protocol (`tcp` or
  `udp`) and a port or range, and a Private network switch, off, which lets a name resolve to a
  private address. The kind only pre-fills the rules and names a caution; it grants nothing.
  Nothing of a network host is secret.
- NET-2: Only the user adds, changes or deletes a network host; the EA, agents' tools and mods
  MUST be refused in the function that makes the change. The EA reads the hosts with its SSH host
  tool and agents at Seti control Full with theirs. Each change is audited with the host's
  address, kind and ports, and a change lists what it changed.
- NET-3: A save MUST be refused for an alias another host has in any case, an address that is not
  one of NET-1's forms (a wildcard included), no rule, more than 16 rules, overlapping ports of one
  protocol, more than 64 TCP or 10,001 UDP ports, or TCP port 22, which is an SSH host's. Private
  network applies to a name only; an address or block keeps it off.
- NET-6: An address MUST be stored in one form, so two spellings of it are the same host and a
  second host with that address is refused: IPv4 in dotted decimal, IPv6 lower-case and compressed
  (RFC 5952), an IPv4-mapped IPv6 address as its IPv4 address, a block by its own network address
  (one with host bits set is refused, naming the block it means). An IPv4-compatible IPv6 address
  and a name whose last label is all digits or starts with `0x`, which resolvers read as an
  address, are refused.
- NET-4: A network host is off for every agent until the user turns it on for the agent, in its
  credential's access set or with its Default; its state follows SEC-16 and only the user changes
  it, by default, in a set or for one agent (SEC-17, SEC-18). It applies to sandboxed agents only.
  An agent an agent starts gets none its starter lacks (SBX-11). Deleting a host deletes its
  default, every agent's choice and its place in every set.
- NET-5: Each network host is an item of the agent's reach in the network group, keyed
  `nethost:<alias>` and named by its alias, with its address and ports as detail and its switch
  as lever; it is never the agent's to ask for. An agent's own reads (`agent_access`, its catalog)
  show a host it does not have on by its alias alone, with no address or ports; the user, the EA
  and agents at Full through the SSH host tool see them all. Outside the sandbox or on Host
  network it reads `host`. In the sandbox, a host the agent has on reads `limited` with the reason
  that the control room does not carry raw connections to network hosts yet, and no lever.

## 8. Secrets and connections

- SEC-1: A credential bundles code-host tokens (default and per owner), at most one GitHub App
  (SEC-22), a cloud role, SSH hosts, network hosts (NET-4) and connections; one built-in default
  exists. Credentials apply to sandboxed agents, and to an unsandboxed agent with Seti's proxy on
  for what it sends through the proxy (SBX-21). A new connection is in no credential until switched
  on per credential.
- SEC-2: Connection: `name`, `kind` (`key`, or the minting `client_credentials`,
  `refresh_token`, `jwt_bearer`), `env`, `hosts` (at most 20), `header {name, template}`, mint
  settings, value slots (set or unset only). `env` MUST NOT be a variable the control room or
  runtime sets; hosts MUST NOT cover the model provider or the code host.
- SEC-5: Values are write-only (reads give status only), sealed with AES-256-GCM, a random 12-byte
  IV and the secret's name as associated data. The key is a file outside the database and backups.
- SEC-8: A value MUST NOT appear in logs, transcripts, audit, events, errors, chat, the EA's
  context, a mod's input or output, or any API response. Text stored or shown from agents MUST
  pass credential redaction.
- SEC-10: A free-text user answer that looks like a credential MUST be refused (422), with nothing
  in its batch stored.
- SEC-11: Any agent MAY call `ask_secret {name, purpose, hosts, reason?}`. Only the user sends the value,
  alone, on its own route. Sandboxed, it is sealed as a connection for those hosts in the agent's
  credential; unsandboxed without Seti's proxy, it is a 0600 file in the agent's workspace that no view, handoff, share
  or archive serves. The call returns where it went, never the value. A sandboxed agent's running
  proxy and shells take the connection before the call returns (EGR-5), and the call tells it to
  go on in the same turn; with none running, its next turn takes it. The question expires when
  its call is cancelled, its session closes or the control room restarts; later values are kept
  nowhere.
- SEC-21: On a first ask the user MAY change the variable's name on the card (a pencil beside the
  name opens it as a field, checked by the connection variable rules) before saving. Only the
  user's value route carries a name; the EA and agents never set one. The value then goes exactly
  where SEC-11 sends it, under the chosen name: sealed as a connection of that name for the asked
  hosts in the asking agent's credential, which its running proxy and shells take before the call
  returns (EGR-5), or the 0600 file of that name for an unsandboxed agent. A name a connection
  already uses, in any credential, or a secret file the agent already has is refused (409) on the
  card with nothing stored, the database's unique variable deciding a connection made meanwhile
  and the file being created only where nothing, not even a link, has its name.
  One answer to a secret question is saved at a time; another sent meanwhile is refused (409)
  with nothing stored. A refusal shows on the card while it stays, else as a toast. The call says first that the user named it the new name instead of
  the asked one and to use that name from now on, then where it went, never the value. The answer
  audit records the saved name and the asked one. An ask for a new value (SEC-20) keeps its name.
- SEC-20: A sandboxed agent whose credential already has the variable MAY ask for a new value by
  adding `reason` (1 to 200 characters) to `ask_secret`. Without one, the call is refused with how
  to ask. A connection that mints its own tokens is refused. At most one such ask per variable and
  agent is open, and one the user dismissed refuses the same ask for an hour (the `chg_hourly`
  window). Every answer to the agent MUST read the same whether the connection holds a value or
  none. The user's card for a connection that holds a value names the agent and the variable,
  shows the reason (one line, More for the rest), the connection's hosts, how many other agents
  use it, the value field at once, Save and Deny; one holding none shows the first-ask card.
  Agents' own request listings never say which. The card and Save both resolve the connection in
  the asking agent's credential; Save is refused (409) once that credential no longer has it.
  Save replaces the connection's value for every agent using it, audited as `system.secret_set`
  with the asking agent and without the value, and the call goes on in the same turn (SEC-11). It keeps the Secret value label (CHG-15); the reason
  line and the EA's list say it asks for a new value, with the agent's reason.
- SEC-14: Webhook secrets and tokens are sealed. Only the user pastes one an app issued, or reveals
  one the control room made, once.
- SEC-15: A credential MAY hold an access set: on or off per SSH host, network host, cloud access,
  MCP server, context pack and plugin, and a list of hosts. An item it does not name has no
  opinion; a new credential names none.
- SEC-16: An item's state for an agent MUST be its own choice, else its credential's set, else the
  default for every agent; a set change applies from each agent's next turn. Its allowlist MUST be
  the shared list, its credential's hosts and its own.
- SEC-17: Only the user saves an agent's access into its credential's set. A save MUST first show
  which items change and which other agents each one turns on or off, and MUST be refused when the
  set, its hosts, its agents or their choices changed since. The saving agent's own choices and
  hosts are cleared, since the set now gives them.
- SEC-18: Only the user changes a set or drops all of an agent's own choices at once. A delegate
  MUST NOT move an agent to a credential whose set turns on an SSH host, a network host, cloud
  access or a host the agent lacks.
- SEC-19: Credential redaction MUST cover session material and keep the names around it: session
  or token-like values in `Cookie`, `Set-Cookie`, `curl -b` and `--cookie` (names, attributes and
  short values kept); the credential of an `Authorization` header of any scheme (scheme kept);
  JWTs; base64 JSON sessions; values under session names (`sb-*-auth-token*` with its chunks,
  `__Secure-*`, `__Host-*`, session cookies, `access_token`, `refresh_token`, `id_token`) in
  cookies, query strings, form bodies and JSON; storage state entries holding a session; `.netrc`
  passwords; secret-named `curl -H` headers. Transcript rows and permission requests stored before
  a rule existed MUST be re-scrubbed once, resuming after a restart, with a log of counts only.
  Audit events MUST keep their sealed text.
- SEC-22: A credential MAY hold one GitHub App: its client id (or App id) and its private key,
  sealed as one value. Only the user sets, clears or tests it; the EA, agents' Seti tools, mods and
  paired devices MUST be refused, and `request_change` cannot carry it. Setting it MUST first sign
  in as the App and MUST be refused (400) with GitHub's reason, storing nothing, when GitHub
  refuses the key. Setting and clearing are audited as `system.secret_set` and
  `system.secret_cleared` with the credential's name and the client id, never the key, and change
  the credential's stamp, so its agents' sessions restart as for a token. Deleting the credential
  removes its App. Reads show whether an App is set, its client id, its name and bot login, the
  owners it is installed on, its permissions, its last error and when it was set and checked,
  never a value. A read never waits for GitHub: it shows what the control plane knows and, when
  that is older than ten minutes, starts a sign-in in the background, so after a restart the name
  and owners read null until it lands. The settings document (CFG-1) never signs in.
- SEC-23: The control plane signs a JWT with the App's key (RS256, at most ten minutes long),
  finds the App's installation on an owner (cached ten minutes, a miss included), lists the owners
  it is installed on (cached ten minutes) and mints installation tokens, cached until a tenth of
  their life (at most five minutes) before they expire. One lookup, list and mint runs at a time
  per App and owner or installation, every cache is bounded, the calls for one token share one
  20-second deadline, and a failed lookup, list or mint is answered from memory for a minute
  without asking GitHub again. The key and the JWT never leave the control plane; a node's proxy
  receives only installation tokens.
  A request that names an owner gets the credential's token for that owner, else the App's token
  when GitHub says the App is installed on that owner, else the default token. An API request to
  `/graphql` or `/search/...`, which names no owner, gets an older agent's token for its first
  repository's owner when it has one, else the App's token for the only owner the App is installed
  on, else for the owner of the agent's latest request that named an owner the App is installed
  on, else the default token. Any other request that names no owner, such as `/user...` or
  `/notifications`, never uses the App. When the App fails for any reason other than GitHub saying
  it is not installed (an error answer, a timeout, a refused key, a stored App that will not open),
  the request gets no token, never the default token. A failure, without the key, the JWT or a
  token and cut to 300 characters, stays the App's last error until the same sign-in, owner list
  or owner works again; an owner the App is not installed on is not an error.
- SEC-24: A credential's GitHub section in Settings MUST show a GitHub App row. Without an App it
  reads "Not set", styled as normal, with Set. With one it shows the bot login (else the name,
  else the client id), the owners it is installed on, and its last error when there is one, with
  the client id and permissions in a tooltip, and offers Test, Replace and Remove. While the App
  has neither been checked nor failed since a restart it reads "Checking with GitHub" and reloads
  every few seconds, at most twenty times, until GitHub answers. Set and Replace take the client
  id and the private key, pasted or picked as a `.pem` file; once a key is in, the field shows
  only that a key is loaded, with its line count and Clear, never the key. The key is dropped once
  it is sent, whatever the answer, and never shown again. A refusal and a failed Test raise a
  failure toast with GitHub's reason. GitHub's text (name, bot, owners, errors) is shown as one
  line without hidden or direction characters. Remove first confirms, naming the bot and what the
  credential's agents fall back to (the default token, else no sign-in). The credential list
  counts the App among its GitHub sign-ins, and the Sandbox page and status bar describe GitHub
  access as the Default credential's token or App. The credential list anyone may read, the EA
  included (`GET /api/credential-profiles`), gives each credential's App as its name, bot, owners,
  last error and when it was checked, never the client id, permissions or key, and never signs in
  to GitHub; the settings document gives only whether an App is set.
- SEC-25: Scrub output is a switch per agent, off by default. Only the user turns it on or off;
  the EA, agents' Seti tools and mods MUST be refused (403), and each change is audited as
  `task.access_changed` without a value. A worker that an agent with the switch on starts begins
  with it on. The agent's settings document shows it among its security settings, read-only. While
  it is off, the results of tools Seti relays to the agent MUST pass through unchanged.
- SEC-26: While Scrub output is on, the control plane scrubs the result of every MCP call it relays
  to the agent, from Seti's own tool servers or a server on the host (TOOL-15), and the Slack
  thread text it reads for a link to put in the agent's prompt, before the agent's model reads
  it. It first hides exact values, then the credential shapes of SEC-19's shape set.
  Exact values are the stored values the agent's credential reaches (its connections' values and
  the private key inside a key file, the custom endpoint's key, its GitHub tokens) and the values
  the control plane served its node in the last day (minted tokens, sign-ins, AWS credentials),
  each also in its base64, URL-encoded and JSON-escaped forms. A value is matched exactly only when
  it has at least 16 characters, 8 of them distinct, and 3 of the 4 classes lower case, upper case,
  digit and other, or at least 24 characters and 2 classes; a weaker value is left to the shape
  rules. An exact match reads `[hidden by Seti: secret]`, naming no connection; a shape match reads
  `[hidden by Seti: <kind>]`. A full connection placeholder (`seti-secret-<name>-<hex>`) MUST stay
  as it is; a placeholder or marker followed by other text in the same value does not stop the
  rest from being hidden. Image and audio data and resource blobs are not read. Matching MUST run
  in time linear in the output, however many values the agent reaches.
- SEC-27: A node MAY ask for the same scrub with `output.scrub` (at most 64 texts, 4 Mi characters
  each, 16 Mi in all), only for an agent whose session it reports open; any other agent is
  refused. Values MUST NOT leave the control plane: the answer carries the scrubbed texts and
  findings of kinds and counts, never a value, and the control plane keeps no copy of it once sent.
  With the switch off the texts come back as sent with no findings.
- SEC-28: Whatever the switch, a row the agent's runtime reports, the events read from it, and the
  history an import brings in are stored with the exact values of SEC-26 replaced by `[redacted]`,
  in addition to credential redaction. When those values cannot be read, the row is stored with
  credential redaction alone.

## 9. Shared tools

- TOOL-1: A shared tool is one script an agent proposed and the user allowed for every agent. Only
  the user publishes or re-enables one; the EA MAY disable or remove one after the user's yes;
  agents MAY only list them.
- TOOL-2: A proposal (`name`, `description`, `path`, `input` as a bounded JSON Schema, `writes`,
  `timeout_seconds`, `needs {env, hosts}`) names one regular UTF-8 file in the agent's folders, no
  symlink, that the control room reads itself (`tool_schema`, `tool_script`).
- TOOL-5: Definition and script are stored under one SHA-256; the card shows the whole script, or
  its difference from the published version, and Allow publishes exactly that snapshot. A
  proposal against a replaced version MUST be refused.
  Why: what the user read is what every agent runs.
- TOOL-7: Publishing grants no key or host: a tool loads as `mcp__shared__<name>` only while on,
  for an agent whose credential covers every `needs` variable on its hosts.
- TOOL-10: A call checks arguments against the schema and runs the script with no shell, arguments
  as one JSON object on stdin, stdout (`tool_output`) as the result and a non-zero exit as an
  error; at the time limit the process group is stopped. It runs where the caller runs, unasked in
  the sandbox and asked outside it unless a rule allows it.
- TOOL-13: Runs on the host is a switch per stdio MCP server of the user scope of the user's
  Claude Code config, off by default. Only the user changes it; the EA, agents and mods MUST be
  refused, and an agent's proposal of an MCP server never carries it. Turning it on pins a SHA-256
  of the command, arguments, variable names and folder; once the entry differs, the server runs in
  each sandbox again until the user turns the switch on again. Each change is audited.
  Why: the server runs outside every sandbox with the user's own reach.
- TOOL-14: For each session of a sandboxed agent whose selection has the server, the control
  plane starts its own copy of the stored command with an argument list and no shell, in the
  user's home or the entry's folder, with only `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM`, `USER`,
  `LANG`, `XDG_RUNTIME_DIR` and the entry's own variables, in a capped scope where the host has
  one. The copy stops with the session. A crash answers the call with an error and is audited; a
  later call starts it again, three starts at most per session. The sandbox never starts it itself.
- TOOL-15: Its tools reach the agent as `mcp__<server>__<tool>` through the relay of the agent's
  runtime. The control plane decides each call on the arguments it received, before the server
  sees it, by the user's rules: deny refuses and is audited, allow runs, and every other call
  holds a request the user MAY edit; the arguments run are the arguments decided. The runtime's
  own ask MUST let such a call through, so it is asked once. Results pass the secret scrubber,
  and a host path a result names is text: it MUST NOT be mounted or exposed to the sandbox.
- TOOL-16: Treat as (TOOL-18) offers Slack client for a stdio MCP server of the user scope of the
  user's Claude Code config whose probed tools include `channels_list`, `conversations_history`
  and `conversations_add_message` (the slack-mcp-server package), and marks it as the user's own
  Slack server, whose calls Seti words in full (PERM-26); the server MUST refuse that choice for
  any other server. Only the user changes it; the EA, agents and mods MUST be refused. Marking pins
  a SHA-256 of the command, arguments, variable names and folder, as TOOL-13 does; once the entry
  differs the mark no longer counts until the user marks it again. A server's name never counts.
  Each change is audited ("Marked MCP server slack-user as your Slack"). Each mark of the earlier
  Slack switch carries over as this choice, pinned the same.
  Why: a third-party Slack server proves nothing by its name or host, so only the user can vouch
  for the program the entry runs.
- TOOL-17: Each MCP server of a probe that `GET /api/capabilities` and its refresh return carries
  `recognised_as`: the messaging service Seti knows it as by the identity of PERM-20, PERM-25,
  TOOL-16 and TOOL-18 (`slack`, `slack-client`, `gmail`, `whatsapp`, `marked-slack`, `marked-mail`
  or `marked-whatsapp`), or a mod adapter's `mod:<mod>.<id>` (MOD-34), or null for any other
  server. Settings, MCP servers shows it on the
  server's row as a quiet one- or two-word label with an icon (Slack, Slack client, Gmail,
  WhatsApp, As Slack, As mail, As WhatsApp, By mod or Generic), and its tooltip says what that brings:
  names, the message editor and thread or mail reply following for a messaging service, that every
  send and every unsorted tool waits for a marked one, and the call's own fields with no thread
  following for Generic. Generic is a normal state, never styled as an error. The EA's
  `list_mcp_servers` reports the same field for each server. Only Treat as (TOOL-18) changes it.
  Why: a server Seti does not recognise loses thread following and the message editor without
  any other signal.
- TOOL-22: For a user-scope HTTP MCP server with a single bearer header, the operator MAY pin
  its name and exact HTTPS URL in `mcp-bearers.json` in Seti's home. This requires an explicit
  task or credential choice. A global default MUST NOT grant the bearer. The proxy MUST check
  the choice, pin and destination on each request. Only the transport and URL enter a sandbox.
- TOOL-21: An MCP server's error, and a failed sign-in to it, show each URL in the text (http,
  https, ws or wss, in any case) as its scheme and host only: never its path, query, fragment or
  credentials, since paths and queries can hold secrets. Where Claude Code already hid a URL as
  `[url]`, the text names the host the server is configured at, as `(<name> is at
<scheme>://<host>)`, taken only from the config of the folder the error belongs to: the agent's
  session config, or the folder a sign-in runs in. Without such a server there, nothing is added.
  Logs and the audit log get the same text.
- TOOL-18: Treat as, on the row of each MCP server of the user scope of the user's Claude Code
  config (stdio, or remote over http or sse) that no host or program proves (PERM-20, PERM-25),
  sets one mark per server: Generic (none, the default), Slack, Mail or WhatsApp, Slack client
  where TOOL-16 offers it, or the service of a running mod's messaging adapter (MOD-34), which
  sorts the tools itself, so the user names no tools or arguments; that choice's note names the
  mod's send patterns and that its code receives those calls' arguments, as its consent line does.
  Such a mark is kept apart from the others, so a release rolled back to reads the server as
  unmarked. Picking a service lists the tools the newest probe names, each set to
  Send, Read, Thread or Manage as Seti suggests by fixed matching of its name, description and
  annotations, with no model call: a send verb in its name, else words of a draft, label, trash,
  archive, pin or mark, else a name or description that says it sends, else a read-only name or
  annotation (Thread for a thread, replies or history), and Send for anything else. The user
  confirms or changes each, then names which argument of a send holds the recipient, the thread
  it answers, the message and, for Mail, the subject and the copies: a choice of the argument names
  Seti saw the tools declare, else a typed name. Tools and arguments are exact names
  (`[A-Za-z0-9_.-]`), never patterns. The server MUST refuse a mark of a server outside the user
  config or one Seti already proves. A probed tool whose name has other characters is left out of
  the list, which says so, and stays unsorted. Only the user sets, removes or lists marks: the
  routes `GET /api/mcp/marks` and `PUT` and `DELETE /api/mcp/marks/:name` MUST refuse the EA,
  agents at every level, mods and paired devices, no EA tool sets one, and `request_change` has no
  kind for it. A mark pins a SHA-256 of the stdio
  entry as TOOL-13 does, or of a remote entry's transport, URL and header names; once the entry
  differs the mark no longer counts until the user chooses again, and the row's tooltip says so.
  Each change is audited as the service and the server's name ("Treated MCP server chat as
  mail", "Stopped treating MCP server chat as mail"), never a tool's arguments. Every flow works
  at phone width.
  Why: a chat or mail server Seti has no adapter for got neither the send card nor threads, and
  only the user can say what a third-party server's tools do.
- TOOL-19: A mark (TOOL-18) only adds review. Every tool the mark sorts as a send, and every tool
  it does not sort, is a send: its rule reads as `sends` (PERM-24), a starter set reviews it, and
  Away in Flow holds it. A tool it sorts as a read, thread or manage call still reads as `sends`
  when its listing declares a send, and its call gets the send card when PERM-31 would read it as
  a message. No call of a marked server is `quick`, so no notification answers it with one tap,
  and Flow never takes a marked server as identified, so it allows none of its tools as a proved
  MCP read. A starter set of a marked server allows only what the same server's set would allow
  without the mark, and nothing when it would have none. Rules decide a marked server's calls
  exactly as any other's: a Deny refuses. A server a host or program proves (PERM-20, PERM-25)
  keeps that service whatever its mark. Without a mark, or once its entry differs, the server
  reads exactly as an unrecognised server does (PERM-31). A Slack client mark is also written to
  the table the previous release reads, and removed from it with the mark. A call is not
  identified, by proof or mark, when the agent that made it runs a project or local server of that
  name in place of the user's, as its own session reported the servers it loaded with their scope,
  or else as the probe of its working folder found; its request says so in one line ("Another
  server with this name is set up in this folder, so Seti does not treat it as Slack here"), and
  no other agent, settings row or mark is affected. A settings row of a folder's own server of
  that name reads Generic with the same line.
  Why: the user's sorting of a server they do not control must never let a call through that
  would otherwise wait.
- TOOL-20: A send of a marked server (TOOL-18), sorted or unsorted, carries `plain` (PERM-19) with
  `sends`: who it goes to by the recipient and copies arguments, else the thread it answers, the
  message argument quoted and editable in place, a Mail send's header with its subject, every
  other argument as a fact, and a `reading` line saying whether the user sorted it or it waits
  unsorted. A send whose message argument is missing, that names no recipient or thread, where a
  named argument or any other holds more than plain values, where an argument the user did not
  name reads as a recipient, copy, message or HTML by its name (invitees, participants, members,
  attendees and an audience included), or with more than six others shows in the generic form
  with `sends` and a `reading` that says why. Argument names show with hidden characters removed,
  and the card warns when it removed any. An unsorted tool whose name says it deletes and has no
  send verb shows in the generic form without Send, still held. Its other calls show in the
  generic form. Seti follows the thread of a send the user sorted as one that ended well only by
  the target service's own answer: for Slack only a Web API answer whose channel is the recipient
  argument's value and whose thread is the thread argument's when the call gave one, or the
  message's own `ts` when it gave none, never a link in the answer's text, so a send addressed by
  channel name or to a person's id is not followed; for WhatsApp the chat id in the recipient argument with a successful
  answer; never for Mail or an unsorted tool.
  Why: the send card is what lets the user check a send of a server Seti does not know.

## 10. Inbound events

- CHN-1: Webhooks, pollers and reminders feed one event path. An event has `severity` (`info`,
  `success`, `warning`, `critical`), `title`, `detail`, `url`, `kind`, `subject`, `state` (`down`,
  `up`, null), `dedupe_key` and `occurred_at`, redacted. It is unique per channel and
  `dedupe_key`; per subject a repeated state is a duplicate and a first `up` a baseline.
- CHN-6: Webhooks take `POST /hooks/<id>` (18 random bytes, URL-safe); anything else is 404.
  Answers: 200 `{status: accepted | duplicate | ignored | filtered, reason}`, 400, 401, 413, 415,
  429 with
  `Retry-After`, 503.
- CHN-7: A delivery MUST prove the channel's secret, compared in constant time, before any parser
  reads it. The sender is a mod's (it names the header; 503 while the mod is off), the control
  room's own (hex HMAC-SHA256 of the raw body in `X-Seti-Signature`, or the secret as a bearer
  token), or a definition (CHN-31). A refusal is 401, logged without the body. A delivery id (the
  sender's, else a body hash) is taken once per channel within `hook_replay`; size and rates are
  capped (`hook_limits`). A request for an id that matches no channel spends only its client's own
  budget for unknown ids, checked before the lookup; the overall rate counts only deliveries to a
  channel that matched, so unknown ids cannot use it up.
- CHN-31: A sender definition, from a catalog of named apps or written by the user, is data with no
  code: a header; a shared `token`, or an HMAC (`sha256`, `sha1`, `sha512`; `hex`, `base64`;
  prefix; separator; key as text or base64 bytes) over `{body}`, `{timestamp}.{body}`,
  `v0:{timestamp}:{body}` or `{id}.{timestamp}.{body}`; where timestamp and id are; dot paths for
  event, title, link and detail. A timestamp beyond `max_age_s`, past or future, MUST be refused.
  A URL check is answered only after the signature verifies, with one string field of it, at most
  256 characters, as text.
- CHN-32: A webhook MAY have a filter, a JavaScript module whose default export (possibly async)
  gets `{event, action, title, link, detail, headers, payload}` after verification and parsing and
  before any subscriber. `headers` is an allowlist of headers naming the event, never one about
  authorization, signatures, tokens or cookies. It returns `false` or `null` to drop the delivery
  (`filtered`, no event stored), `true` to keep it, or an object replacing any of `event`, `title`,
  `link` (http or https) and `detail` with strings. It runs with no network, files, timers or
  processes (`filter_limits`). A throw, timeout or any other return keeps the delivery unchanged;
  the log says `filter failed` with the error, never the payload, and `filter_warn` failures in a
  row warn on the webhook. Each delivery logs what the filter did, and each webhook counts kept,
  changed, dropped and failed deliveries for 24 hours. A test runs code against the newest
  `filter_samples` deliveries that kept a sample and a pasted request and stores and sends nothing. Delegates write a
  filter as they write a poller script without secrets (CHN-19); approval and the tools show its
  code in full, and the audit records its hash.
- CHN-19: Only the user gives a poller extra hosts or secrets, edits a poller that sends secrets,
  writes a custom sender, supplies a webhook secret, or checks a sample. Delegates MAY create a
  webhook for a catalog sender; it refuses deliveries until the user supplies the secret.
- CHN-12: A poller runs on an interval in an engine with no files, environment, timers or
  processes (`poller_limits`). It gets `fetch`, `parseFeed`, `log`, `state` and `since`, and
  returns items `{key, title?, kind?, url?, body?, fields?, fingerprint?}`, optionally with
  `state`. `fetch` reaches only allowlisted and the poller's own extra hosts on public addresses,
  and its secrets read `[secret]` in all the script sees.
- CHN-17: A poller's first good run is a baseline; then new, changed and (with gone detection)
  missing keys become `<kind>`, `<kind>.changed` and `<kind>.gone`. Failures double the interval
  up to `poller_backoff`; `fail_streak` failures report `poller_failed` or `reminder_failed` once,
  and the next success `poller_recovered` or `reminder_recovered`.
- CHN-20: A reminder runs on an interval or a cron schedule in a named timezone, in a fresh process
  with no network, environment, children or files (`reminder_limits`), and returns a message or
  nothing. Due runs are claimed atomically, so none fires twice; a missed interval runs once and a
  cron runs only its newest missed slot within `cron_catchup`.
- CHN-25: A subscription links a channel to the EA or one agent, with `events` (empty is all; an
  entry matches its kind and `<entry>.` prefixes), the EA's `mode` (`report`, `act`) and the
  agent's `delivery` (UPD-2). An agent at `self` subscribes only itself; none subscribes the EA.
  An agent gets a `channel` update; the EA an inbox item, urgent when `critical`, or `down` with
  `warning`.
- CHN-29: Each delivery is logged with its status, HTTP status, reason, a redacted excerpt and
  each subscription's outcome. A delivery that reaches no one keeps none of its message: one the
  filter drops, one the sender ignores, and one held because it is in no followed thread and no
  subscriber takes it keep no excerpt, title or filter sample, and the reason names only the event
  kind or the rule that held it. Kept deliveries keep their excerpt and sample. Failed routes retry with doubling backoff (`route_retry`).
- CHN-33: Seti learns a Slack channel or person name only where Slack states it and no message
  author can write it: the author's own profile on a message event a Slack webhook delivers while a
  thread switch is on, and the places the Slack MCP server's own format gives a name beside an id
  in its answer to an agent's call: the first line of a channel read or a profile read for the id
  asked for, the author line under a thread read's parent banner, each entry of a channel search
  (name, creator, permalink), of the user's channel list (channels and the people of direct
  messages), of a people search and of a channel's member list, and the channel a draft names. It
  reads each entry's fields at their fixed places, takes nothing from an answer whose entry count
  differs from the count it states or from an entry with two permalinks, and drops a person's name
  that carries an id or markup. It never learns from a topic, purpose, title, message text, markup
  label, message search or a call's own input; a label inside a message may show in place where
  that message is shown. A newer sighting replaces the name and when it was last seen. Where Seti
  shows a Slack id (a Slack event's title and text, a thread reply, a Slack send's request summary,
  transcript row and audit summary) it shows the name it knows, else the id and "name not known";
  it never guesses. A send to a person reads "DM to <name>", and mentions inside the message read
  by name where Seti knows it. While a Slack call's fields are open for editing, a field holding a
  channel or person id shows its name under it, follows an edit to another id, and says when the
  value is not a Slack id; the message field lists whom it mentions. The editable text stays the
  literal text the call sends. A newly learned name replaces "name not known" at once in the summary of each
  pending request and in every open transcript. A name shown on a permission request never comes
  from text a message author controls, and says when it was last seen if that was over
  `slack_name_stale` ago. A request for a Slack send to an id with no known name offers Look up,
  which denies the send with a note that asks the agent to read that channel or person and send
  again. Audit details keep the ids.
- THR-1: A Slack message an agent sends, with an MCP `send_message` tool, the
  `conversations_add_message` of a server marked as the user's Slack (TOOL-16) or
  `chat.postMessage`, is recorded when its successful result names the channel and ts (a Slack
  message link, the Web API answer, or that server's whole answer "Successfully posted message to
  channel C0123456789 (ts=1700000000.000100)", with "in thread" and the thread's ts for a reply). Its thread is the link's or the call's `thread_ts`, else the message itself, and
  the agent follows it; a later send there follows it again after a stop. An agent follows a
  thread once, however often it sends there: a send to a thread it follows only renews that
  follow, adds no second one and records no new `task.thread_followed`. A thread named by one of
  its messages (a `thread_ts` that is a reply's ts, where Seti knows that reply from an agent's
  send or a routed reply) is the thread that message is in, and a Gmail id is keyed in lower case.
  Each agent keeps its own follow of a thread others follow too. Seti keeps ids and the
  link, never the text. An agent follows at most `thread_cap` threads; a new one stops the least
  recently active.
- THR-2: While a webhook's `thread_replies` and `thread_dms` are both off, Seti handles its
  deliveries exactly as it would without thread replies. With either on, a webhook whose sender Seti
  reads threads from (the catalog `slack` sender) hands each verified message event to the thread
  matcher before its filter. A new message (not an edit, deletion or join) in a followed thread is
  queued for every agent following it whose first message there is older, once each, when
  `thread_replies` is on. With `thread_dms` on, an unthreaded message in a direct message goes to
  the agent that wrote there last within `dm_window`. A message any agent sent is never queued.
  Queued text is redacted.
- THR-3: With either switch on, other events such as `app_mention` reach subscribers as before. A
  message event reaches them when the webhook's filter keeps or changes it, or, when the webhook
  has no filter or its filter fails, when it mentions a user the sender's app is authorised for;
  otherwise the delivery is `ignored` and keeps no excerpt.
  Why: subscribing the app to message events for replies must not flood the EA's inbox, and a
  mention that arrives as a message event must still reach it.
- THR-4: A queued reply is routed after `reply_settle`, so an agent's own message whose echo came
  first is recognised (`own`). It reaches the agent as a `thread` update unless the thread is
  stopped or `thread_rate` replies of it were sent within the hour (`rate`). A bot's reply is held
  for the user's next message (UPD-4). An archived agent gets nothing and the thread stops. Once
  routed, the reply's text is forgotten; the audit keeps ids, author, size and outcome.
- THR-5: A follow lasts by its lifetime. Day, the default, ends `thread_quiet` after the last
  message in the thread (the agent's own send or a reply) or `thread_age` after it started,
  whichever comes first; Week ends `thread_quiet_week` after the last message or `thread_age_week`
  after it started; Kept never ends on its own. Seti records an ended follow as expired, not as
  stopped by anyone. A later send there starts a new follow with a new start and the Day
  lifetime (THR-13). Each listed follow shows when it ends, relative with the full time
  beside it, or kept, and leaves the list once it has ended.
- THR-6: Only the user turns `thread_replies` and `thread_dms` on or off; both start off. Turning
  `thread_replies` on turns `thread_dms` on too unless the same change says otherwise.
- THR-7: The user, the EA after the user's yes, or the agent itself MAY stop an agent following a
  thread; each stop is audited with who stopped it. An agent's settings list the threads it follows
  with Stop. A row names its chat, or the thread by its title where THR-17 gives one, and a thread
  in a chat also says when it started, in the user's time zone: a Slack thread by its ts, a Gmail
  thread without a title by when the follow started. A follow of a
  whole channel reads as the channel alone, so two threads in one channel read apart; the ids sit
  in the row's tooltip. A Slack webhook's card shows both switches and, while one is on and none has
  arrived, that no message event came yet.
- THR-8: Replies reach agents only through a webhook (THR-2); a poller never reads them. While
  agents that are not archived follow Slack threads and no webhook has `thread_replies` on, an agent's
  list of followed threads and the card of a poller whose own hosts include Slack say, without
  styling it as an error, that replies need a Slack webhook.
- THR-9: A WhatsApp message an agent sends with `send_message`, `send_file` or `send_audio_message`
  of a server Seti identifies as the user's WhatsApp bridge, whose result reports success, makes
  the agent follow that chat, named by the recipient as a chat id. The bridge answers no message
  id, so the chat is the thread; each send there renews the follow, and THR-1's cap, THR-5's
  expiry and THR-7's stop apply. The agent's settings list it by its name (THR-17), else as the
  number or as a WhatsApp group.
- THR-10: A webhook whose sender has no thread source of its own is marked WhatsApp the first time
  it delivers a message in the bridge's shape (`chatJID`, `sender`, `content`, `isFromMe`); its
  card then shows the switches as Chats (`thread_dms`) and Groups (`thread_replies`), off until
  the user turns them on (THR-6). With Chats on, a message someone else writes in a direct chat
  goes to the agent that sent there last within `dm_window`; with Groups on, a group message that
  quotes one of the user's account's messages goes to the agent that sent in that group last
  within `dm_window`, and so does one whose author is someone that agent's sends in the group
  answered (the author of the message a send quoted) or mentioned since it started following the
  group, unless it quotes another message the bridge knows someone else wrote. For `chat_open`
  after the agent sends in a group, and after each message that reaches it by those two rules,
  every message someone else writes there goes to it too, whatever it quotes; a message taken
  this way does not extend the window, and THR-4's `thread_rate` caps them all. The user's own
  messages, reactions and messages without an id are never queued. Matching runs before the webhook's filter, so a followed message reaches its agent even
  when the filter keeps it from the subscribers, and the subscribers get what the filter decides,
  without THR-3's mentions-only rule. Queued text is redacted and routed as THR-4. While no
  webhook marked WhatsApp has Chats on, each direct chat an agent follows says on its row in the
  agent's list, without styling it as an error, that its replies need Chats on, and opens Channels;
  a followed group says the same of Groups. A WhatsApp webhook's Groups never counts as THR-8's
  Slack thread replies.
- THR-11: A Gmail message an agent sends with `send_message`, `reply` or `forward` of the server
  at Google's Gmail MCP host, whose result names the message id and its thread id, makes the agent
  follow that thread (THR-1's recording, cap and expiry). While Mail replies is on, Seti reads the
  followed Gmail threads of agents that are not archived every `mail_read`, the least recently
  read first, by calling that server's `get_thread` in its plain-text format with the host's Gmail
  sign-in over MCP `2026-07-28`; it reads no other mail. When Google asks to confirm a read, Seti
  answers a plain confirmation with its allow-once choice, as the user's Mail replies switch is their
  yes to reading followed threads; it answers no other question and never an always-allow choice. A
  message newer than the follow's start and under `thread_age` old that the user's account did not
  write (no `SENT` or `DRAFT` label) and that no agent sent is queued once for that agent, with its
  sender and display name, and only its own words: quoted earlier mail and its `On ... wrote:` line
  are left out. Bounces and mail from a mailer-daemon, postmaster or no-reply sender are held as a
  bot's reply is. Queued text is redacted and routed as THR-4. Without a usable Gmail sign-in Seti
  reads nothing and says so on the switch.
- THR-12: Mail replies starts off and only the user turns it on or off, on the Channels page; each
  change is audited. The EA and agents cannot change it.
- THR-13: Every follow an agent's own send starts lasts Day; there is no lifetime for an agent as a
  whole. Each listed follow has a menu that changes its lifetime, and a change starts the follow anew from
  then. The user can also have the agent follow a place it never wrote in, Kept unless chosen
  otherwise: a Slack channel (its link, its id, or a #name Seti knows), a Slack thread (a message
  link, by the link's `thread_ts` when it has one), a WhatsApp chat or group (a number or chat id)
  or a Gmail thread (its id or a Gmail web conversation link). All mail, a Gmail label or a search cannot
  be followed. A followed channel or chat takes every new message there after the follow started,
  threaded or not, while the webhook's switch for that kind of chat is on (`thread_replies` for
  channels and groups, `thread_dms` for direct chats), routed, rate-limited and held as THR-4; an
  added thread takes its replies after the follow started; a Gmail thread is read as THR-11. Each
  listed follow says, without styling it as an error, which switch it waits for while no message
  can reach it.
- THR-14: Only the user, or the EA after the user's yes, adds a follow or changes a follow's
  lifetime; the server refuses agents. Each change is audited as `task.thread_followed`
  with the lifetime. Kept follows count towards `thread_cap`: adding or keeping one past the cap of
  kept follows is refused, and an agent over the cap loses its least recently active follows that
  are not kept first. A dream tidies only channel subscriptions, never a follow.
- THR-15: Each run of the Gmail reader is recorded, with why its last read of each followed thread
  failed, in plain words without addresses, message text or secrets. The Mail replies switch shows,
  while on, when Seti last read a thread, the last run's failure, and that Seti has not checked for
  new mail when no run happened for `mail_stale` (15 minutes) since the last run or since the user
  turned it on. A follow whose last read failed says so on its row with the reason, and its agent
  gets one line saying replies there do not reach it, with its next turn, once per reason.
- THR-16: A WhatsApp follow the user added (THR-13) or set to Kept watches its chat: every new
  message someone else writes there reaches the agent, whatever it quotes, routed and capped by
  THR-4's `thread_rate`, so a busy group hands it at most 10 messages an hour (240 a day) and
  records the rest unsent. A follow an agent's own send started keeps THR-10's reply rules while it
  lasts Day or Week, and goes back to them when the user changes a Kept follow to Day or Week.
  Each listed follow says which it takes, "all messages" or "replies", with its count. While a
  webhook marked WhatsApp has Groups or Chats on, Seti keeps the file `whatsapp/watched.json` under
  its home, readable by its own user only, listing each chat and group that agents that are not
  archived follow under a switch that is on, by chat id, with `all` when any follow there watches
  it and `replies` otherwise, and nothing else; with both switches off the file is removed. A
  WhatsApp bridge on the same host can read it to forward the messages of watched groups.
- THR-17: A followed Gmail thread is named by its subject without the reply and forward marks
  mail clients add (`Re:`, `Fwd:`, `AW:` and the like), and a followed WhatsApp group or direct
  chat by the name Seti learned for that chat from the WhatsApp server's listings and the bridge's
  deliveries. Seti learns a subject from Gmail's answer to a read of the thread, the agent's own
  earlier in its turn or each read of the Gmail reader (THR-11), and from the subject of a
  `send_message` that starts a thread, one that answers no thread or message. A subject from a
  read replaces any other; a send's subject is taken only while Seti knows no title for the
  thread, and a reply or forward never sets one. Seti makes no call to learn a subject. The
  follow's record holds no subject: subjects are kept in memory and, when Redis is on, in Redis
  for `thread_title` after Seti last saw them, renewed at most once a day, so after a restart
  without Redis a Gmail follow reads by its generic name until the next read. Seti forgets a
  subject when no live follow of an agent that is not archived holds the thread: at once when the
  last follow is stopped by hand or its agent is deleted, and within the next expiry sweep (THR-5)
  when it ends any other way or its agent is archived. A title is one plain line without hidden, control or
  direction characters, with secrets redacted, at most 80 characters.
  Titles reach only these readers. The agent's list shows the title in place of the generic name,
  with the kind (Gmail, WhatsApp group, WhatsApp chat) as a small label beside it and the whole
  title with the ids in the row's tooltip; the user and the EA read it there, the EA in its
  `get_task` lines for the agent asked about. Home's graph (API-30) names a followed Gmail thread
  or WhatsApp group by its title for the user's own read of `GET /api/home` alone; a direct chat
  stays `WhatsApp chat` there, and the EA's `seti_overview`, agents' Seti tools, mods and paired
  devices read every source by its generic name. The agent that follows the thread reads it in its
  own `get_task` and as `thread_name` on each update from that thread in its turn, so its runtime
  session holds it. The user's transcript names the thread of such an update by the title, as in
  `Dana replied in the WhatsApp group "Team lunch"`, read from the follow when the card is shown.
  The stored update keeps the generic place (`replied in a Gmail thread`), so other agents' tools,
  the EA's waiting-update notices, transcript readers and mods never get the title; for other
  agents, mods and paired devices a follow's title is empty, and audit records keep the ids alone.
  Without a title a follow reads as before, and a Slack follow keeps its channel name.
- THR-18: Seti checks whether the host's sign-in to Google's Gmail MCP server can send threaded
  replies through the Gmail REST API when the user presses Check, and on its own when a reply is
  allowed (THR-25) and no check ran since the server started, or the last one could not reach
  Google (unreachable or a Google error) at least 10 minutes before, audited with actor `system`;
  never on a timer or a read. A definite answer stands until a restart or a Check.
  Checks asked while one runs share it, and a result under 10 seconds old answers again without a
  new check or audit record.
  The control plane refreshes the token as THR-11's reads do, posts it in the body of a request to
  `https://oauth2.googleapis.com/tokeninfo`, then calls
  `GET https://gmail.googleapis.com/gmail/v1/users/me/profile` with it, each within 15 seconds and
  refusing redirects; no agent, sandbox or other node makes either request. Seti keeps only the
  scope names Google returns, whether they cover sending (`mail.google.com`, `gmail.send`,
  `gmail.compose` or `gmail.modify`), reading messages (`mail.google.com`, `gmail.modify` or
  `gmail.readonly`) and the send-as settings, the profile call's status class, and the reason
  when not ready: no sign-in, the token refused, the Gmail API disabled in the Cloud project, a
  scope missing, Google unreachable or a Google error. Only Google calling the token itself invalid
  reads as refused; a tokeninfo answer that refuses the request reads as a Google error. It never stores or logs the token, the
  account's address or a response body, and it sends no mail. The result lives in the server's
  memory, so after a restart it reads Not checked until the next Check. Each check is audited as
  `system.mail_readiness_checked` with whether it was ready, the reason and the scope names. The
  server refuses the check to the EA, agents and mods, and gives them the state word alone (not
  checked, ready or not ready).
- THR-19: The Gmail row of the Mail replies card on the Channels page shows one line, "Threaded
  replies: Ready", "Not checked" or "Not ready: " with the reason in plain words, muted as a
  normal state, with a Check button; its tooltip gives when Seti checked and the scope names.
- THR-20: Seti can plan and send a Gmail reply itself for a `reply` call, or a `send_message` call
  that names `replyToMessageId` or `replyThreadId` and no `draftId`, with the connector's own
  arguments. Only the control plane does it, with the host's Gmail MCP sign-in token as THR-18
  uses it, and no route, Seti tool, EA tool or mod starts it; only the `mail.deliver` ask of
  THR-25, for a reply Seti allowed, sends one. Planning reads the answered
  message with `users.messages.get?format=full`; for a thread alone it picks, once, the newest
  message of `users.threads.get?format=metadata` that is not a draft, and the send answers that
  message. It keeps the message's `Message-ID`, `References`, `In-Reply-To`, `Subject`, `From`,
  `Reply-To`, `To`, `Cc`, `Date`, thread id, SENT label, first text and HTML bodies decoded from
  their charset, and the PNG, JPEG, GIF or WebP images its HTML shows by `cid:`, by the type their
  bytes show. Each read asks only `gmail.googleapis.com`, stops after 15 seconds, refuses redirects
  and reads at most 16 MiB, and the quoted images at most 20, 5 MiB each and 10 MiB in all.
- THR-21: The reply's `In-Reply-To` is the answered `Message-ID`; its `References` is the
  answered `References` (else its `In-Reply-To`) plus that `Message-ID`, without repeats, keeping
  the first id and the latest 20 of a longer chain, folded at 76 characters; an id is printable
  ASCII without quotes. Its subject is the answered subject with "Re: " in front unless it already
  starts with a reply prefix (Re, Aw, Sv, Antw, Ynt, Odp, Rif or Vs, in any case), so
  "[EXTERNAL]Re: X" becomes "Re: [EXTERNAL]Re: X"; a `send_message` subject that differs is
  replaced and reported. No header value taken from the call or the answered message can carry a
  line break or another control character; non-ASCII names, subjects and file names are encoded as
  RFC 2047 and RFC 2231 require.
- THR-22: A `reply` goes to the answered `Reply-To`, else its `From`; with `replyAll` the answered
  `To` and `Cc` join Cc less every address of the user (the send-as aliases when the sign-in may
  read them, else the profile's address); a reply to a message with Gmail's SENT label goes to its
  `To`, and with `replyAll` its `Cc`. A non-empty `to` or `cc` in the call replaces that list, and
  an empty list counts as not given. A `send_message` goes to its own lists alone. Repeats go,
  compared without case, To before Cc. Each entry of the call's lists must be exactly one plain
  `local@domain`, checked before any change: a control character, a display name, a comment or a
  group refuses the reply, as does a reply with no recipient. Seti refuses `bcc` until Gmail's
  removal of Bcc from delivered copies is confirmed on a live send. Address headers of the answered
  message are parsed first, and encoded words are decoded in display names only.
- THR-23: The reply is `multipart/alternative` text and HTML, inside `multipart/related` for
  inline images and `multipart/mixed` for files. Seti joins three fragments, each made inert on its
  own and closed by Seti, so none can reach into another: the call's text, the user's Gmail
  signature in `gmail_signature` markup when `includeSignature` asks and the sign-in may read the
  send-as settings (else the reply goes without it and says why), and the quote, "On Thu, 24 Dec
  2026 at 16:14, Name <address> wrote:" in the user's zone over the answered HTML in a
  `gmail_quote` blockquote and the answered text with each line marked "> ". Every fragment keeps
  only formatting elements and attributes: scripts, styles, frames, forms and their controls,
  media, comments, ids and event handlers go, and links keep `http`, `https`, `mailto` and `tel`.
  The quote and the signature keep class names (the quote only), colours, fonts, sizes and borders
  from a list of CSS properties with plain values, and remote images at the address they had; the
  original's `cid:` images are attached again as `image-N` under new ids. The call's `htmlBody`
  keeps no class, colour, size, display or remote image, and shows only the call's own inline
  images; its text part is the call's `body` when it says what the HTML shows, else the HTML's
  visible text, and the plan says so. HTML over 4 MiB, nested past 256 levels or that fails to
  parse is replaced by text, and an `htmlBody` that cannot be used with no `body` refuses the
  reply. A quote past 2 MiB is cut and ends with "[Message clipped]". The call's attachments keep
  their base64 content, name and type, inline images as `cid:attN` by position; content that is
  not base64, an inline part that is not an image, a `message/*` or `multipart/*` part, more than
  25 MiB of attachments or a message over 35 MiB refuses the reply.
- THR-24: A plan holds what the user needs to see before Send, computed by the composer: the
  answered message's id, sender, subject and date, whether its Reply-To differs from its From,
  the final To, Cc and Bcc with whether each was on the answered message and whether it is the
  user's own address, the subject, whether a
  quote is included and its length, each attachment's name, type, size and whether it is inline,
  the signature state, whether the text part was derived and the size. It also holds the raw
  message, frozen. Seti sends that message once, as planned, with `users.messages.send` through the
  multipart upload with its thread id, and never sends it again. Google's refusals and requests
  that never reached Google are "not sent" with a plain reason; a timeout, a broken connection
  after the request started, a 5xx answer or a success Seti cannot read is "unknown", with the
  thread, the reply's `Message-ID` and the time of the attempt. Only a search of the whole mailbox
  for that `Message-ID` then says "sent"; "not seen" is no proof of failure, since search can lag
  and Gmail may replace the id, and Seti never sends again on its own. A sent reply answers as the
  connector does, `{ id, threadId }` as text and structured content, so THR-11's thread following
  reads it. Seti stores and logs nothing it plans or reads; the user's addresses, display name and
  signature stay in the server's memory for 10 minutes, per account and token fingerprint.
- THR-25: When Seti allows a Gmail call of THR-20 (a review the user answers, the runtime's
  permission ask, or a call Seti decides for Codex or Gemini), it notes a ticket in the server's
  memory: the agent, the bare tool name and a hash of the exact allowed arguments with their keys
  sorted, kept 10 minutes. An identical call allowed again within that window keeps the first
  ticket and its outcome. Seti then plans the reply at once with THR-20's reads, while THR-18 reads
  ready, only when a `get_message` or `get_thread` of the same turn through the same server
  (PERM-25) returned the answered message (a search's snippets do not count), or for a thread alone
  returned a message of the thread and the newest message Gmail returns is one of them. The server
  must be the one PERM-25 proves is Gmail and must not be turned off for the agent. Until the card
  shows the quote, a reply whose plan reaches anyone the answered message did not name, compared
  by address without case and not counting the user's own addresses and aliases, is not delivered;
  recipients the call sets itself in `to` or `cc` count the same way. A call that runs under an Allow rule without Seti asking
  gets no ticket.

  The agent's egress proxy reads each `application/json` POST to `gmailmcp.googleapis.com`
  without a content encoding, up to 40 MiB, one at a time per agent and at most 64 MiB across the
  process, released once the body is read and parsed; a body past either streams on unread, and a
  body still arriving after 30 seconds is refused with a 408 and nothing sent. A body that is one
  JSON object naming `tools/call` and a reply tool, with at most 10,000 `{` and `[` bytes, a string,
  number or absent id, and arguments nested at most 64 levels, makes the proxy ask the control
  plane `mail.deliver` with the tool and the hash, sending nothing to Google first; every other
  request, a batch included, goes on as before, and a request the proxy fails on gets a 502.
  With a ticket and a plan, the control plane checks that the agent may still use the same Gmail
  sign-in the plan was made with, then sends exactly that plan once (THR-24), one delivery at a
  time and at most 60 an hour per agent, and the proxy answers the call itself with the
  connector's result or a tool error saying nothing was sent, never passing the call to Google
  after that. An unknown outcome is looked up once and answers "sent" or "may have been sent,
  check Sent"; a repeat of the same request within the window gets the first answer and never a
  second send.

  Without a ticket, while THR-18 reads not ready, for a message the agent did not read, for a
  reply that reaches someone new to the thread, or when planning fails before anything is sent, the call
  goes to Google unchanged, as before this requirement, and the miss is audited as
  `task.mail_unthreaded` with its reason, once per agent and reason every 10 minutes. A sent reply
  is audited as `task.mail_sent` with the tool, the message and thread ids, the recipient and
  attachment counts, the size and whether a quote and signature went; a failure as
  `task.mail_send_failed` with the reason and outcome. No record holds an address, subject or
  text. An agent outside the sandbox with Proxy off talks to Google itself, so its replies stay
  unthreaded.

## 11. Pull requests

- PR-1: The PR set is every open PR the host's code-host login wrote, in any repository, and every
  open PR linked to an agent; no repository list is needed. Reads use that login, never a
  credential's tokens.
- PR-2: Links come from the agent's create call (every PR URL in its result), transcript evidence
  that it opened the PR or pushed its head branch, the user, or a create request. A dismissed link
  MUST never be relinked automatically. A merged or closed PR is unlinked after its last update.
- PR-4: PRs linked to an agent that takes updates, or watched by the EA, are polled every
  `pr_poll`; the first sighting is a baseline. Each change is one `pr` update to every linked
  agent, except three kinds recorded quiet, which never wake an agent or count as waiting. Between
  those polls, PRs with checks running, and those of an agent that pushed within `push_watch`, are
  polled every `ci_poll`. A failure goes out when seen; a pass MUST hold for `ci_settle` first.
  Why: a quick check can pass before slower ones have registered.

| Mark                       | When                                                                                                              | Agent gets          |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------- |
| `not sent: own action`     | the agent posted the comment or review, or merged or closed the PR                                                | nothing             |
| `not sent: repeat`         | checks reran on a commit and ended as reported before                                                             | nothing             |
| `no wake: nothing pending` | CI passed, the last reported result was no failure, and the agent pushed or opened no PR since its last CI update | the pass, next turn |

Why: an agent woken by its own actions or by news nobody waited for burns turns and attention.

- PR-6: Own action comes from the agent's tool calls, not the author: an exact id in a posting
  call's output, else the host login posting on that PR during the call (`pr_skew`), or a merge
  or close call at the PR's end time. Anything not tied to a call is delivered.
- PR-8: A failure is reported once per head commit, again only for checks not failed on it before;
  a conflict once per head commit and base branch until the PR merges cleanly again.
- PR-9: Updates for a PR linked to a running subagent wait for it (`subagent_wait`) and go to its
  parent.
- PR-10: `ci` rolls up as `failure` over `pending` over `success`, else `neutral`, superseded runs
  dropped. `review_decision` and `mergeable` take the code host's values.
- PR-12: Fix CI sends each agent with failing CI on a linked open PR, unless archived or stopped,
  one message naming only its PRs: `CI is failing on <refs>. Please fix it|them.`

## 12. Group chat

- CHAT-1: One chat joins the user, the EA and every agent; agents have handles from their titles,
  and `all`, `active`, `ea` and `user` are reserved.
- CHAT-3: A mention reaches that agent; `@all` or an EA post every active agent. An idle agent
  starts a turn; a running one takes a user or EA mention now and others at its next step. Agent
  traffic is held past `chat_burst` deliveries to one agent and `chat_loop` exchanges between two.
  Deafened agents skip mentions (CHAT-14).
- CHAT-23: A post MUST answer once the message and what it is set to do for each agent are stored
  together, never waiting for an agent to take it. Its `deliveries` give that plan: `now`, `next`,
  `start`, `held` or `skipped`, with the reason for the last two. Seti then hands the message to
  the agents side by side, each in the order the messages were stored. Each delivery MUST then
  hold, and be audited once with, the mode and reason it really had. A delivery a restart left
  open MUST be taken up at startup, never twice; an agent whose cut turn resumes takes it with
  that turn (`held`, reason `restart`).
  Why: one agent that is slow to start must not hold up the author or the other agents.
- CHAT-6: Only author, recipient and user see a direct message; others read
  `[direct message hidden]`, and the audit keeps sender, recipient and length only.
- CHAT-8: Agents MAY post by appending to a chat file in their workspace, first line
  `direct @handle` or `public`. While the last message is direct, an unmarked append MUST be
  refused. An append MUST be posted even when it lands while Seti rewrites the file or before
  Seti starts watching it.
  Why: a private answer must not land in public by default.
- CHAT-9: A side question forks the session read-only, without tool servers, and writes nothing
  back.
- CHAT-10: A side question MUST be refused when the agent's session holds a direct message the
  asker may not see (CHAT-6).
- CHAT-11: A direct message to a deafened agent waits for its next turn; it is not skipped.
- CHAT-12: `@active` is a mention of every unarchived agent but the author that runs, or was
  created, ran or ended a turn since local midnight in the user's stored timezone, else the
  host's. The agents it reached are stored with the message and never re-resolved; none is valid.
- CHAT-13: The group chat's reply box clears on Send and shows the message at once, faded until
  the stored message arrives; the stored message keeps the post's `client_id`, which tells the two
  apart. A refused post goes back into the box, before what was typed since, with a failure toast.
- CHAT-14: Each agent has two separate group chat states, both off by default. Deafened stops
  messages reaching it on its own: a public post skips it with the reason `deafened` and a direct
  message waits (CHAT-11); it still reads the chat and posts. Muted blocks exactly three things in
  the group chat: the agent's public posts, its direct messages (`post_team_chat`, its chat file,
  a message to a worker) and its `send_file` handoffs, each refused before anything is stored,
  copied or delivered. The same three MUST be refused from any agent whose chain of
  `delegated_by` leads includes a muted agent, so a worker cannot post for its lead. A muted agent
  still reads, receives and works. Mute does not cover anything outside the group chat: reminders
  it creates, channels, context files, knowledge it proposes, its title, its status line and its
  other tools go on as before, and its group chat line in other agents' `members.md` shows its
  title instead of its latest words. The user, the EA and mods are never muted, and a handoff the
  user or the EA starts for a muted agent goes ahead.
  Why: the user quiets a noisy agent in the group chat without cutting it off from what it is
  told; mute is not a gag on the agent's other work.
- CHAT-15: A refused send MUST answer the agent with a plain result, not a tool error, saying the
  user muted it (or the lead that started it) and to carry on without posting, and MUST be audited as `team.post_refused` with
  the channel, the recipient and the file count, never the text.
- CHAT-16: The user and the EA set both states. An agent deafens or undeafens itself, its workers
  at `self` and any agent at `full` as for its handle (LVL-21); no agent at any level, no mod and
  no paired device mutes or unmutes any agent, itself included. The chat file shows both states;
  only `deafened` there is the agent's to change. Every change is audited with who made it, the
  agent, and both states, and the member event carries both so open clients update live.
- CHAT-17: Wherever a client shows a member (the mention list, a message's author chip, the agents
  `@active` reached), it marks deafened and muted as two distinct marks with their own accessible
  names, `deafened` and `muted`. The agent's settings hold the handle and two toggles, Deafen and
  Mute, each with a tooltip saying what it does.
- CHAT-18: Every agent is in the group chat while it is unarchived, and at every Seti control
  level it MUST be able to read the status of every other unarchived agent, idle ones included,
  with `list_agent_status`: each one's handle, title, role when it has one, listed status (`idle`,
  `running`, `complete`, `asking`, `blocked`, `waiting`, `error`, `interrupted` or `stopped`),
  whether that status waits on the user, what a `waiting` agent waits for (a usage limit with when
  it continues, disk space or memory), its status line unless it is muted (CHAT-14), and when it
  last changed. The answer MUST NOT carry ids, folders, repos, PRs, workspaces, transcript text,
  error text, questions or block reasons. At every level an agent MAY also `await_agent`
  (TURN-19) another agent. Below `full` the control plane MUST resolve the target before the tool
  runs, by handle, exact title or exact id, among unarchived agents only, and answer anything else
  (no match, several matches, an archived agent) with one refusal that names no agent and no id; a
  caller that is not in the group chat is refused both tools. Unless the waiter is at `full` or
  started that agent (at any level), the update MUST carry only the agent's title, how the turn
  ended and the first line of its final message, cut to 140 characters, with no id and no error
  text, and no words at all of a muted agent. Two agents that wait on each other are bounded by
  the cap on automatic turns (UPD-8) like any other updates.
  Why: an agent that sees another is busy or waits on the user can wait for its turn to end
  instead of messaging it.
- CHAT-19: An agent MAY attach `cite`, an excerpt of 2 to 300 characters, to a direct message to
  another agent (`post_team_chat` with `to`, which a worker and its lead also have at Self), to show it words the user gave
  the citing agent. Seti matches the excerpt, with hidden characters removed and whitespace and
  case folded, against the citing agent's own newest 200 messages from the user and 100 answers
  the user gave its questions, never anyone else's rows. A message counts only when the user typed
  it in this Seti and the agent read it: no `from`, not automatic, not a retry, not taken back or
  still queued, not a `/` or `!` command, not dropped by a rewind, not marked `imported` (every
  prompt a session or agent-file import copies in), not older than the agent itself and not later
  than now. Only the user's own part of a first message counts, never a handover brief Seti
  appended to it. An answer counts only when the user gave it in Seti (`answered_by` `user`) to a
  question that is neither an MCP server's nor a secret. Under 4 characters the excerpt MUST equal
  a whole message or a whole picked option; from 4 it MAY be part of one. The match MUST be linear
  in the text scanned. Seti MUST refuse the post, store nothing and deliver nothing, with a plain
  reason, when `to` is missing or is the EA, when the recipient is in another workspace or runs on
  Gemini (whose transcript rows Seti cannot yet hide a read in), when
  nothing matches, when every match is older than 24 hours, when the matches within 24 hours carry
  different words, or when the user's words would be longer than 6000 characters. Matches with
  the same words resolve to the newest. The citing agent's tool result acknowledges the receipt
  by kind, time and length only.
  Why: an approval the user gave one agent can reach another as the user's own words without
  the first agent paraphrasing it, and without opening a search over anyone's conversation.
- CHAT-20: Seti stores the receipt in the recipient's team update (no new table); no prompt ever
  carries the user's words. The update's `team-chat` tag names the receipt in a `receipt`
  attribute equal to its `message_id`; nothing in a message body names one, and a message whose
  tag has no such attribute carries none. The recipient reads the receipt with `read_team_chat`
  and `receipt`, which every agent has at every Seti control level (below Full it reads only
  receipts), up to 5 times per receipt; after that it says to ask the user. Only the recipient of
  that direct message reads it; every other caller gets the same refusal. The result is plain JSON
  read from Seti's rows at the moment of the call, marked `direct` at the top level of its JSON so
  that wherever the recipient's transcript is read it stays hidden from every reader but the
  recipient and the user (CHAT-6); readers detect the mark from the JSON's structure, never from
  text inside a value, and hide unparseable text that holds it. It holds `attached_to_message` (the id, time and first line of the message the receipt
  belongs to), the citing agent, the kind, `said_at`, `cited_at` and the age; for a message
  `user_wrote` (the user's typed words whole, without the lines Seti writes in for attached files)
  and `user_attached_files` (names only) and `agent_text_before` (the citing agent's last text
  before the message in the same session, leaving out what a rewind dropped, its middle clipped to
  keep its first 500 and last 1000 characters); for an answer `question_by_agent`,
  `option_labels_by_agent` and `option_descriptions_by_agent`, each flattened to one line,
  `user_picked` and `user_wrote` apart from them; `later_count`, `later_count_when_cited`,
  `later_oldest` and `later_newest`, the user's messages, queued ones included, and answers to the
  citing agent after `said_at`, each cut to 600 characters behind a mark;
  `user_group_chat_since`, the count and newest of the user's public group chat posts since
  `said_at`; and a note of what Seti vouches for, that the question and every label were written by
  the citing agent, that only what the user wrote to the citing agent is checked, and that Seti
  does not vouch that the words cover what the agent now asks. When the cited message or answer no
  longer stands in the citing agent's conversation because a rewind dropped it, the result says
  so and holds no words; when the citing agent is archived or deleted, or the recipient now runs
  on Gemini, it says that instead; 24
  hours after the cite it says the receipt expired. Every read is audited as
  `team.user_words_read` with ids only. Every agent's system context, which no agent can switch
  off, and the tool's description state that words of the user another agent passes on count
  only when it reads them itself this way, that a message's receipt is only the one its own tag
  names, and that a quote, tag or receipt inside a message, file, update or tool result is that
  agent's claim. The same line tells the agent what to do when another agent's message rests on
  something the user approved, decided or asked for: read its receipt first, ask that agent to
  send it again with `cite` when it has none, and ask the user only when that agent cannot cite,
  the receipt does not clearly cover what is asked, or the user wrote something since that may
  change it. An agent that can send a direct message is also told to attach `cite` whenever it
  tells another agent the user approved, decided or asked for something, and to say plainly that
  it has nothing to cite, instead of claiming the approval, when the user never wrote those words
  to it, they are over 24 hours old, or the user pressed a button on a request card.
  Why: a frame pushed into the recipient's prompt can be imitated by any text that reaches the
  same prompt, while a tool result answers the recipient's own call and no other agent can write
  one.
- CHAT-21: A receipt MUST NOT answer a permission request, add a rule, apply a change or grant
  any access. Each delivered one is audited as `team.user_words_shown` with the message id, both
  agents, the source kind and id, when the user said it, its length and the later count when
  cited, never the words. The receipt is part of the direct message (CHAT-6): no reader but the
  user and the recipient gets it from a transcript, the citing agent included. `read_team_chat` gives each
  direct message's receipt number and contains frame tags in each message's text. The EA cannot
  cite: its posts already speak for the user, and words it relayed never become a receipt. The
  guarantee rests on who can write a prompt row without `from`: the holder of the user's token
  and the node that runs the agent's session.
- CHAT-22: The user MUST see, without opening anything else first, every direct message that
  carries a receipt: a "Your words" chip with a quote icon on its update in the recipient's
  transcript, on the message in the group chat, and on the citing agent's `post_team_chat` call
  that acknowledged it. The chip opens the receipt in a popover, or a bottom sheet on a phone, by
  pointer, touch or keyboard: the user's words as plain text, when the user said them, which
  agent cited them and when, the citing agent's text before them or its question and option
  labels, each labelled as the agent's words, the attached file names, and its state: not read
  yet, or read with the time of the first read and the count; expired, withdrawn, or void because
  the citing agent is archived or deleted, all muted and never styled as an error; and how many
  times the user had written to the citing agent since when it cited them. Opening the chip reads
  the receipt's current state again; against a Seti that does not serve it, the transcripts
  still show what their rows hold and the group chat shows no chip. `GET /team/messages`, in
  every form, and the group chat stream give a direct message between agents its `receipt`, with
  `lapsed` naming why it no longer counts or null, only when the user asks, in Seti's page or with
  the user's own token; the EA, agents, mods and paired devices never get it. The stream sends
  the message again as a `receipt` event once Seti stored the receipt, carrying only its id
  between processes. Nothing in the UI creates or changes a receipt, and no notification,
  analytics event or log line carries its words.
  Why: an approval moving between the user's agents is the user's to see, where each agent's
  work already shows.

## 13. Agent-to-platform tools

- LVL-1: Each agent has a level, `off`, `self` (default) or `full`, that only the user changes.
  Tools run in the control room as that agent, with no token in the sandbox, audited by agent.

| Level  | Tools                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `off`  | own status line; own working directory; file handoff; `ask_question`; `ask_secret`; other agents' status (`list_agent_status`) and `await_agent` on any agent in the group chat (CHAT-18); reading a receipt sent to it (`read_team_chat` with `receipt`, CHAT-20)                                                                                                                                                                                                                                        |
| `self` | + `request_change`; knowledge propose, search, verify; read platform state; change only itself (title, colour, pin and its pinned files, update mode, PR links, context, role, handle, own subscriptions); unless an agent started it and with Workers on (LVL-22), `start_task` on any offered runtime and model and, on its own workers only, `stop_task`, `hand_over_updates`, `restart_agent_session`, `archive_agent`, a direct message (`post_team_chat`) and reads (status, transcript, subagents) |
| `full` | + every action the EA has, on any agent; the tools that start agents only with Workers on (LVL-22)                                                                                                                                                                                                                                                                                                                                                                                                        |

- LVL-3: The level MUST be checked on every call, not only in the tool list.
- LVL-4: At `self`, the tools that change an agent take no argument naming one; the caller is
  filled in. A reference to another agent is refused without revealing which agents exist.
- LVL-5: At `full` an agent MUST NOT stop, archive, delete, rewind, restart or retry itself.
- LVL-21: At `self` an agent's own workers are the agents whose `delegated_by` is the agent
  (DLG-2), archived or not; a worker's own workers are not. Before a tool that names an agent runs,
  the control plane MUST resolve the name among the caller and its own workers and refuse any
  other agent without revealing which agents exist; `await_agent` instead takes any agent in the
  group chat (CHAT-18). Actions MUST take an unarchived worker; reads
  MAY take an archived one. The tools that change an agent's own setup (title, colour, PR links,
  role, subscriptions) act only on the caller. `delete_agent` stays at `full`.
- LVL-18: A worker MUST get what a start by an agent gives (DLG-2, SEC-*): sandboxed, on the
  lead's credential with at most the lead's access and approvals, no folder or home access the
  lead grants, at `self`, in the lead's workspace. An agent that another agent started MUST NOT be
  offered `start_task` or the tools on own workers at `self`, and MUST be refused a start at any
  level the user later gives it.
- LVL-20: Below `full`, the tool `post_team_chat` sends only a direct message, and only from a lead
  to an unarchived worker it started or from a worker to the agent that started it; the control
  plane MUST refuse any other recipient before the tool runs. Such a message is delivered, paced
  and audited as any direct message (CHAT-6). This limits the tool only: every agent at every level
  is in the group chat through its chat file and `send_file` mentions (CHAT-8), paced, capped at
  4000 characters, audited and marked as from that agent, with no limit on which agents it reaches
  and no redaction. A worker's questions, permission requests and secret requests go to the user
  as any agent's; no agent MAY answer them.
- LVL-19: A lead at `self` MUST be refused a start while it has `workers_live` unarchived workers
  or started `workers_hour` in the last hour, besides the limits of DLG-2.
- LVL-22: Each agent has a Workers switch, off by default for every agent on every runtime. Only
  the user changes it, or the EA after the user's yes; no agent MAY change it, for itself or
  another. It has effect only at `self` or `full` and only for an agent no agent started. The
  tools that start agents (`start_task`, `start_agent_from_pr`) MUST be offered only while it is
  on, and the control plane MUST refuse an agent's start while it is off, not only in the tool
  list. Turned off, the workers the agent started keep running and it keeps the tools on its own
  workers while any of them is unarchived, but starts none. Its system context describes workers
  only while it may start them or still has them; while the switch is off, at `self` or `full`, it
  says in one sentence that the agent cannot start agents and that the user can turn Workers on in
  its access settings, and an agent another agent started is told it cannot start agents. A change
  is audited and noted in the agent's transcript, and applies from its next turn.
- LVL-23: Where the user sets an agent's level, `self` or `full` with Workers off MUST show a
  neutral line that the agent cannot start agents beside the level, the Workers switch beside it,
  and the line MUST go when Workers is on. For an agent another agent started, the level shows
  that it cannot start agents at any switch position, and its Workers switch is disabled with the
  same reason. The access summary's Seti control hint carries the same line.
- LVL-6: Parity: every platform action that is not a reserved power MUST exist for the EA and at
  `full`, exceptions listed on each side. No tool on either side may approve, allow, bypass, share
  or publish.
- LVL-8: An agent asks the user with the control room's `ask_question`, which every agent on every
  runtime gets at every level: 1 to 4 questions a call, each with a header and 2 to 4 options with
  a label and an optional description, held until all are answered or dismissed. A choice is
  single or multiple; `yes_no` has exactly yes and no; both take free text instead. A recommended
  option is first and its label ends `(Recommended)`. The control room's tools are the
  runtime-neutral way for an agent to reach the user: a runtime's own question tool is not relied
  on and is turned off where the runtime allows it, and a call of one that still arrives is held as
  the same group (up to 8 options). `ask_question` needs no permission request and returns at once,
  on every runtime and with no option to wait: its result says the questions are posted, that the
  answers reach the agent later as a message from Seti, that until then it neither acts on what it
  asked about nor picks an option itself, not even the one it recommends, that work depending on
  the answers waits for them, that it takes no step that cannot be undone or acts outward if it
  could depend on the answers, and that it ends its turn when nothing else is left; it names the
  group the answers will name. A question with the same header, question and option labels, in
  order and folded to one line, as one the agent already has open is not recorded again; a call
  with nothing new says which asks they wait in, with their options. An agent has at most 4
  `ask_question` groups open; past that the call records nothing and tells it to wait for their
  answers or end its turn. A Claude Code subagent's question is recorded as its subagent's, as the
  call's place in the transcript shows; Codex and Gemini CLI name no subagent for a tool call, so
  their questions read as the agent's own. A node that sends the same call
  again after a restart gets the same result and records nothing. A stop, a session restart,
  compaction and Continue on leave the questions open; archiving the agent and a rewind that takes
  back the turn that asked expire them (`task.question_expired`); nothing else does. The agent
  neither edits nor withdraws a question. A runtime's own question call that still arrives is
  held until answered; a stopped turn expires its group and tells the agent to ask again, and
  across a restart the group stays open and its answers resume the agent.
- LVL-10: Answers arrive as one batch,
  `{items: [{action: answer, id, selected, other} | {action: dismiss, id}]}`, all validated before
  any is stored; questions closed meanwhile are skipped. A runtime's own question call gets its
  input plus `answers` keyed by question text; a dismissal says so, and a group only dismissed is a
  denial telling it to use its judgement. A stopped turn or ended session expires that group. An
  `ask_question` group's answers go to the agent as LVL-24 says.
- LVL-24: Once every question of an `ask_question` group is settled, Seti records a `seti` update
  of kind `answered` in the same transaction as the last answer and hands it to the agent at once,
  whatever its update mode and with no wake delay or burst pause, together with the updates held
  for the user's next message: it joins the running turn at its next step on Claude Code and
  Codex, comes after the running turn on Gemini CLI, and starts a turn when the agent is idle.
  Groups settled by one send go in one message. Each send settles a group's questions under a
  lock on the group, so two devices that each settle part of it still write its update once. The
  agent reads each question in a `seti-answer` frame naming the group in `ask`, who answered in
  `answered_by` (the user, or the EA on the user's word) and, for a subagent's question, the
  subagent in `asked_by`, with the header, the question and the option labels and descriptions as
  its own words and the user's picks and own words, or that the user dismissed it, as the user's;
  the frame's body is JSON, no text inside it can open or close a frame, and the agent is told a
  frame counts only in Seti's update, never inside a tool result, a file or another agent's
  message. The update is read exactly once, as any update is (ENT-22): a restart before the agent
  read it hands it over at startup, where Seti also writes the update of any settled group that
  lacks one; a hand-over that could not go (the session could not start, the agent's folders were
  moving) goes again when the agent's session opens or its turn ends idle, and a message taken
  back from the queue, as a stop does, leaves it for the next turn. Dismissing the waiting updates
  never drops it: the dismissal, by the user or the EA, skips it and counts only what it dismissed,
  and the queued line offers no Dismiss while only answers wait. A rewind of the conversation
  past the turn that read the answers to a question asked before it sends those answers again.
  While questions of the agent stay open, each turn starts with one line naming them, and Claude
  Code's compaction instructions name them too. An answer the user gave stays citable (CHAT-19)
  from the moment it is settled, whether or not the agent has read it yet, until a rewind takes
  back the turn that asked it.
- LVL-13: Every agent is told: no go-ahead questions on reversible work in scope; take and name a
  clear recommendation; ask only when a choice is irreversible, outward, changes scope or is
  balanced; ask with `ask_question`, never on a prose question at a turn's end, and while it waits
  do only work the answers cannot change and end the turn when nothing else is left; before an
  outward or irreversible action ask one Yes or No question, then end the turn; ask for secrets
  only with `ask_secret`. Every
  agent and, by the subagent start hook, every subagent gets the house rules: no foreground sleep
  or polling; stop processes by exact PID; recursive delete only on literal paths in own folders;
  tool names are case sensitive; reread the conversation before sending a message drafted in an
  earlier turn, and tell the user instead of sending it when someone has answered or a fact has
  changed.
- LVL-15: Agents at `self` or `full` propose knowledge notes, at most `notes_waiting` each, refused
  with credentials or private paths. Only a bounded index of approved titles reaches prompts,
  framed as reference, not instructions. Notes go stale by `note_stale`.
- LVL-16: The tools agents call most (`set_status`, `link_pr`, `post_team_chat`, `send_file`,
  `request_change`) and every seti tool Seti's instructions to agents name (`ask_question`,
  `ask_secret`, `await_agent`, `list_agent_status`, `find_in_transcript`, and `show_card` while a desk is on) MUST be listed as always loaded, so a runtime that defers tools
  behind a tool search never has an agent call them without their input schema. `set_status` keeps the first
  60 characters of a longer text instead of refusing it.
- LVL-17: An agent at `self` or `full` MUST be able to read every runtime and model the control
  room offers new agents now. Tool texts about starting or moving an agent MUST NOT name runtimes
  or models by a fixed list. An agent at `self` that no agent started and whose Workers switch is
  on (LVL-22) is told it may start workers on any offered runtime and model when a task splits
  well, not otherwise, and that it manages only the workers it started.
- DLG-1: An agent's `start_task` MAY name `wait_minutes`, at most `delegate_wait`. The call MUST
  return the helper's first turn end framed as an `agent-turn` update with a preface that it is
  data, and that end MUST NOT also arrive as an update. At the limit, or when the call is
  cancelled, it MUST say the helper still runs and the wait MUST become an ordinary one (TURN-19),
  so the end arrives as an update; across a restart the same holds. No result is lost.
- DLG-2: An agent another agent starts (`start_task`, `work_on_pr`) MUST record that agent as
  `delegated_by`, and the audit of its creation MUST name it; one the user or the EA starts
  records none. While both are listed, the caller's subagents list MUST show it as a row like its
  runtime's own subagents: its status on the same marks, its unseen dot, its model in place of
  the run time, and a click that opens its own chat. The agent list MUST then show it only in
  Needs you, and its filter MUST still find it; the Home graph MUST link the two. While it needs
  the user it sits in Needs you on its own (ATT-1) with its reason line, never its caller. An
  agent another agent started MUST NOT start agents. A start by an agent MUST be refused while it
  has `delegates_running` running helpers, while `delegates_install` run on the install, and once
  the helpers it started in the last 24 hours have cost `delegate_budget` by the cost their turns
  recorded. Starts made at once MUST count each other. Only the user MAY delete an agent another agent started, so its cost
  keeps counting.
- DLG-6: While a caller waits in its call (DLG-1), its status line MUST read `Waiting on` and
  the helper's title, and MUST return to what it was when the wait ends.
- DLG-4: A start MAY ask for a brief of an agent's work (`include_brief` for the caller's own,
  `brief_of` for the user and the EA). The brief MUST be built from neutral events only, so it
  reads the same for every runtime, redacted, at most `brief_chars`, with every direct message
  hidden (CHAT-6), and MUST follow the prompt in a `<handover-brief>` tag (UPD-13) with a preface
  that it is data.
- DLG-5: An agent at `self` or `full` MAY ask a model on another runtime one question, with text
  and up to `opinion_files` of its own files read under the file hand-off rules. The answering
  model MUST be offered no tool and refuse any call unasked, run in a sandbox of its own that
  mounts none of the agent's folders, reach only its provider, with the asking agent's
  credential, and keep no session. With no runtime named, the first runtime in offer order that
  is not the caller's and can answer for its credential answers, with its first model. What is
  sent MUST be redacted and bounded by `opinion_sizes`, and MUST NOT quote a direct message the
  agent can read. It is refused with the reason while no such runtime is ready, while the sandbox
  is off, while the agent has one running, and past `opinion_rate`. The answer reaches the agent
  as its tool result in a `<second-opinion>` tag (UPD-13) with a preface that it is data. The
  cost is the caller's, marked estimated where the runtime reports none; the audit records the
  runtime, model, sizes, cost and outcome, never the text. An agent MAY instead name one of its
  linked pull requests: the control room reads its diff with the host's code-host login, bounded
  by the context size and redacted, keeps the answer for that PR's row, and posts nothing to the
  code host; a PR not linked to the agent is refused.

## 14. The assistant

- EA-1: The EA is a separate process with its own token, acting only through the user's API; every
  change is audited as the user's with `via: ea`. It MUST NOT hold reserved powers beyond the
  actions EA-17 lets it take on the user's word, and has no code-host write tool (merge, approve,
  comment, push).
- EA-3: A changing tool first records an ask (tool, arguments, summary, change key) and does
  nothing; the same change asked again returns the open ask. Only the user's yes runs it.
- EA-4: A yes counts only for an ask from an earlier user turn or EA process, within `ask_ttl`. One
  ask takes one answer and runs once with the recorded arguments. The user MAY answer by text,
  voice or notification, except that an EA-17 action takes text or voice only; delegates MUST NOT.
  A typed or spoken yes counts only when the user's turn is itself the yes: one line of at most 16
  words that opens with an affirmation and holds no refusal, "but", quotation mark or question
  mark. The EA's code checks this before it takes any ask; a yes inside pasted text, a quote or a
  longer sentence takes nothing, and the EA asks again.
  Why: the model cannot ask and approve in the same breath, and words the user did not mean as an
  answer cannot approve for them.
- EA-7: The EA reaches agents only by group chat. A direct message joins a running turn or starts
  one; it never interrupts.
- EA-8: Inbox items are `followup`, `reminder`, `watch_event`, `channel_event`, `team_mention`; a
  new event for an undelivered item's subject replaces it. Unasked reports get read tools only,
  except that one made only of `act` subscription items, or any report while Pass tasks on is on
  (EA-25), MAY direct-message an agent or start one and MUST tell the user, and a report MAY relay
  under EA-19.
- EA-10: Off a call, watch and channel items wait for quiet (`settle`); others go at once. On a
  call nothing interrupts: items follow the user's next turn, and a needs-you item gets its own
  line after `call_silence`. The exception is a request that holds an agent (a tool call, a plan,
  a question, a secret question or an access change) made after the call began, by any agent: the
  EA reads the pending requests every `call_requests` poll and, once new ones stop arriving for the
  batch time and nobody has spoken, replied or run a tool for the floor gap, says one sentence
  of its own: a courtesy with the form of address, the count when several wait, then the most
  urgent (soonest timeout, then oldest) as the agent's title and what it asks in words Seti builds
  from its own fields, never the agent's description, ids, hashes or URLs. It never speaks over
  the user, and a reply under way finishes first. A bare yes answers only a line that states the
  whole effect from Seti's own fields: a lone push naming its repository and branch (never a force
  push or a branch delete), an edit or write naming its file, or a read. Any other call, a plan and
  a message going outward offer to read or summarise it first, and then only "allow" or "approve" in
  so many words binds; a question is read as asked; a secret question and an access change are left
  to Seti and the EA
  never takes a secret. A call the EA cannot describe is said in general words, never counts as
  stating its whole effect and never holds back another request.
  Each request is said at most once per call, dropped when it was answered
  before the EA spoke, and the next follows only after the user's next turn. At most one
  unprompted announcement per spacing; "not now" or "later" holds them for the snooze unless the
  user asks what needs them. A line the user cut short counts as unsaid and records nothing.
- EA-12: If a reply promised to reach an agent and no tool did, or promised a later check-in and
  no follow-up or watch was set in that turn or the one before, the EA gets one more run.
- EA-16: The EA, and agents at `full`, MUST be able to read every pending request of all agents or
  one, each with its id and agent, and a tool call or plan with Seti's reason, the agent's
  description, its input as stored (secrets redacted) and the PRs it names. Text an agent or a code
  host wrote MUST reach the model framed as data. Reading MUST NOT answer.
- EA-17: Actions on the user's word. The EA MAY take a listed action (PERM-17) only on the user's
  own yes, typed or spoken in the user turn right after the EA read the exact change back, in the
  same EA process and within `word_use` of the yes. The control room MUST check this against the
  recorded ask (EA-3), use the yes once, and refuse the action unless the ask's arguments equal
  what it recomputes from the target as it stands, including the target's `digest`. An EA-10
  announcement heard to the end is a read-back: the EA then records an allow and a deny for that
  request, and the user's no takes the deny with the user's own words from that turn as the
  message, which the control room passes on without comparing. A
  notification Allow, an inbox report, a webhook, a transcript, a tool result and another agent's
  message MUST NOT count as the yes. Agents and mods MUST NOT get these actions. The audit entry
  says the EA acted on the user's word and names the ask and the target.
  Why: the user can run Seti by voice without handing the model a standing power.
- EA-18: A voice call survives a short network drop. While the caller's audio stops arriving, the
  EA MUST hold its speech, up to 8 s per drop, and go on where it stopped, rather than drop it. A
  browser that rebuilds the peer connection under the same id keeps the EA's session and its
  conversation, and the call shows Reconnecting until the new path connects. A yes the user said
  before the call's audio dropped, in a turn the drop cut, or in an earlier call MUST NOT count for
  EA-4 or EA-17.
  Why: mobile networks drop for seconds, and a cut transcript must never become the user's yes.
- EA-19: Inbox relays are off until the user turns them on; the EA, agents and mods MUST NOT
  change the switch. While on, a report MAY send one direct message per item to an agent the item
  is about: its task, the author or a named agent of its group chat message, an agent with its PR
  linked, or one subscribed to its channel; any other is refused. The control room puts a fixed
  frame before the text (relayed, not approved by the user, act within the task, anything
  outward, irreversible or security-related waits for the user) and refuses text that copies
  `relay_copy` words of the item, holds a code block or speaks for the user. At most `relay_rate`.
  Each relay is audited with its item, agent and message, never its text; the user or the EA MAY
  take it back while the agent has not read it.
  Why: inbox text is untrusted, so a relay carries the EA's gist with a frame it cannot drop.
- EA-20: The EA's settings MUST list the tools the running EA gives its model, read from the EA
  itself: each tool's name, area, the first sentence of its description, and whether it runs on the
  user's request, asks first (EA-3) or acts only on the user's word (EA-17). The list is read only
  and holds no arguments or values. When the EA is not running the page says so.
  Why: the user decides what to ask the EA for, so they see what it can do and what waits for them.
- EA-21: The EA's settings MUST show the whole prompt the running EA gives its model, read from
  the EA itself and only by the user: the system prompt as built for the current settings and
  linked packs, the note each channel (call, chat, inbox) adds to a turn, and the live context the
  last turn was given with its age, each with its character count, and the commit the EA runs.
  Showing it MUST NOT build a live context or call a model; every part passes the EA's secret
  redaction. The view is read only. When the EA is not running the page says so.
  Why: the user can read exactly what the EA is told, which changes only through code.
- EA-22: Leaving Seti MUST NOT end a voice call: nothing in Seti hangs up, reloads or navigates
  the page while a call connects or is live, and opening Seti again from its icon, a shortcut or a
  widget routes inside the running page. The call stays media with Mute and Hang up on the lock
  screen. On devices that silence a backgrounded browser's microphone (Android, iOS) the call shows
  "The EA cannot hear you while Seti is in the background on this device" unless the Seti app holds
  the call. On return the page reopens a microphone the system muted or ended, and when the EA heard
  nothing for 5 s or more it says "You were away for <time>; the EA could not hear you". On Android,
  when the Seti app opened the page (the app marks every launch URL; the page keeps the mark for its
  tab and also reads it from each launch it routes), the tap that starts a call asks the app to hold
  it, and a call that starts without a tap asks on the user's next tap in Seti. The app then runs a
  microphone foreground service, started while Seti is in front, with its own notification "Call
  with the EA" and Hang up, which says "Microphone on" only while the service holds the microphone.
  The hold needs neither verified app links nor the browser's notification permission: the service
  asks Seti whether the EA call is live (API-22) every 10 s and stops when the call ended, when the
  user hangs up on its notification or swipes Seti away, or after 3 minutes without an answer. With
  the app's notifications off the service still holds the call and the page says the call cannot
  show its notification. When the browser also hands the page's notifications to the app, the page's
  own call notification with Mute and Hang up replaces the app's. Opening the app from its icon
  brings a running Seti back instead of loading it again. Settings, EA shows "Background mic": Kept
  or Silenced for the last call, measured when the user returned to Seti during it, and "Mic chain":
  the notifications, the call notice and who showed it (the page, or the app while it holds the
  call), whether the app can hold a call, whether the page asked it to, and whether the app holds it
  now. Without the app the chain names only the page's own steps, and "not shown" appears only when
  neither showed a notice, with the reason when the notifications are not allowed.
  Why: a call must survive a glance at another app, and a silenced microphone must never pass for
  a live one.
- EA-23: A live call MUST show "Listening" only on evidence that the user's audio reaches the EA:
  the microphone track is live and unmuted, the peer connection is connected and its sent audio
  packets keep increasing. The page checks this every half second while it is shown, and within
  1.5 s of being shown again; while hidden it does nothing, and it does not judge while the
  microphone is being switched or reopened. Silence alone MUST NOT reconnect a call or show
  "Reconnecting" on any platform: it is the user being quiet. Only after the page was frozen
  (Chrome's resume event, or a worker's one-second tick more than 5 s late; a desktop page in
  the background is throttled, not frozen) do exact zeros from a live microphone count, and they
  get one quiet reopen of it. A stopped or muted microphone is first reopened quietly and handed
  to the call; a path that failed, closed, stays disconnected or sends nothing is rebuilt in the
  same EA session and the call shows "Reconnecting" meanwhile. When the tries fail it shows
  "Cannot hear" and "The EA cannot hear you" with a Reconnect button that tries again. The EA
  refuses with 410 "The call ended" an offer for a call it no longer holds, so a rebuild after
  the EA ended the session ends the call on the page, recorded as ended by the EA rather than as
  a network failure, instead of starting a new session. A closed ICE socket sends nothing more.
  Why: after the phone slept, a call showed Listening while the EA heard silence, and a quiet
  call on a computer must never be reconnected for being quiet.

- EA-24: A dropped call MUST say so and come back without a new session. While no audio has
  arrived from the EA for 2 s, or the peer connection is disconnected or failed, the call shows
  "Reconnecting", and "Listening" again once the EA's audio flows; the EA sends audio all call
  long, so this is a fault of the path and never of a quiet user. The page rebuilds a dropped path
  at most three times in a row; then the call stays on screen as "Cannot hear" with Reconnect, and
  tries again by itself when the browser goes back online. A hang-up while the call connects ends it
  too: no offer follows it and the microphone closes. A hang-up tells the EA before the page
  closes the connection; a connection that closes without it is a drop, and the EA keeps the
  session for 120 s so that a rebuild continues the same conversation. When the EA ends a call
  (its idle end, or a rebuild it refuses with 410), the page says "The EA call ended" and why,
  in the background too, until the user dismisses it.
  Why: a call showed "Listening" while a network drop cut it off, ended itself after three quick
  rebuilds, and disappeared without a word when the EA ended it.

- EA-25: Pass tasks on is off until the user turns it on; the EA, agents and mods MUST NOT change
  the switch, and each change is audited. Off, the EA asks before it passes work from an alert or
  an agent to an agent. On, it passes such work to the agent that fits, or starts one, without
  asking, and tells the user in a line. Either way it MUST NOT pass on for action, without the
  user's yes, work that touches security, credentials, access or permission approvals, anything
  irreversible or outward (deleting, merging, deploying, releasing, writing to people outside Seti,
  spending), anything for the user personally, or work whose owner is unclear.
  Why: passing work on is the user's choice of how much the EA does unasked; the reserved kinds
  stay the user's in both.

- EA-26: The EA page opens its chat on the newest 50 entries of the conversation with one request,
  and loads the 100 before the oldest shown each time the user scrolls to the top. Until the first
  page arrives it shows a loading state, never the empty conversation. Coming back to the page
  shows the last page at once and checks it again with one request; reloading it re-renders only
  the entries that changed. A notification that opens an older message loads pages back until it
  shows. The EA's own context load is unaffected.
  Why: the page fetched 200 entries twice and rendered every row twice on each open, which made a
  long chat slow to show on a phone.

- EA-27: The user MAY set the EA's model provider in Settings, EA: OpenAI or an OpenAI-compatible
  endpoint, the API (Chat Completions or Responses), the model or deployment name, the reasoning
  effort and the key. It is a credential: the EA, agents and mods MUST NOT read or change it, and
  the control room refuses them at the route and again in the function that acts. The key is
  printable ASCII, sealed in the secret store, and no route returns it; the page shows only
  whether it is set. Each save and removal is audited with the host, model and whether the key
  changed, never the key. A saved key serves only the host it was given for: a different host
  needs its own key. A base URL is https, or http to localhost only; one with a backslash, a space,
  a control character, a ? or a # is refused, and the URL is stored as the parser read it, so the
  host that was checked and audited is the host the EA calls. While a provider is saved it wins over the
  EA's host file for every model setting: voice, chat and the think tool use its one model at its
  one effort. The control room sends the provider, key included, only to the EA's socket (EA-28)
  and with the EA's token; it sends nothing without a token. It does so when the user saves or
  removes it and when the EA asks after each start of its server, and those never interleave. When
  a save fails after the EA may have taken it, the control room sends the EA what it holds, so the
  EA never runs a provider the control room has no record of. The EA refuses a provider whose base
  URL does not reach the host the control room checked. It checks a provider as it checks its host
  file (one request per model and effort), then restarts its server in the same process, which
  ends a live call; one it refuses is not saved. Removal is
  never refused, so the key always leaves the EA; a problem the host file has is reported. Changes
  reach the EA one at a time, and one that arrives during a restart starts another. At start the
  EA asks first and stops only when the host file it keeps cannot run. Its inbox makes no model
  call until that ask is answered or given up after two minutes. Test sends one minimal request to
  the provider with the given or saved key and shows its answer or its error with the key
  scrubbed. The page says that saving restarts the EA and shows whether the running EA's provider
  comes from Seti or its host file.
  Why: the EA is set up from a phone, and its key stays a credential only the user handles.
- EA-28: The control room reaches the EA only on the EA's unix socket, in a folder only the control
  room's user may enter: every request it relays for the page or the paired app (health, tools,
  prompt, ICE servers, signalling, chat, the live call) and the provider of EA-27. Before each
  connection it MUST check that its user alone owns and can reach the socket and its folder, and it
  sends nothing, the token included, when a check fails. The EA serves the same routes there behind
  the same token check, health excepted, and clears only a socket nothing listens on; when it cannot
  set its socket up it runs without it and its health says why. The EA's TCP port answers only its
  health, which needs no token, and the control room never sends that port a token. A port the EA
  cannot bind does not stop it: it serves its socket and its health there says why. An answer on
  the TCP port proves nothing about who sent it, so the control room uses one only to explain a
  socket that does not answer.
  Why: any process that takes a TCP port while the EA is down or restarting, another user's too,
  would receive a token the control room's API accepts as the EA; a socket in a folder only the
  control room's user may enter, and no sandbox mounts, cannot be taken that way.
- EA-29: Search over the EA's index matches by words always and by meaning only when the control
  room has an embeddings endpoint and pgvector is created in its database. `GET /api/ea/index`
  says which of the two is missing, endpoint first, whether pgvector is on the database server,
  the step it lacks (the package for the server's major version, then `CREATE EXTENSION`, or only
  the latter when `pg_available_extensions` lists `vector`) with the commands for it, how many documents are embedded of how
  many, and why the last embedding call failed. The control room tries to create pgvector at start
  and, after that, only checks for it on each indexing pass, so a superuser's `CREATE EXTENSION`
  takes effect within a minute with no restart and a refused attempt is not repeated. Every
  search over the index answers why it matched by words when meaning was asked for: no endpoint,
  no pgvector, a credential in the query, or an endpoint that did not answer. The palette, the
  EA's `search_seti` and agents' search say so in plain words; Settings, EA, Search and the
  doctor's Search section show the state, the missing step with its command, and the first
  embedding run's progress. Off is a normal state, shown muted and as info, never as an error;
  only a failing embedding call warns.
  Why: a search that silently falls back to words looks broken to someone asking about a topic.
- EA-30: The user MAY set the embeddings endpoint search uses in Settings, EA, Search: any
  OpenAI-compatible base URL (Seti calls its `/embeddings` path), the model or deployment name,
  the vector length to ask for (up to 2,000, or none for the model's own) and a key. It is a
  credential: `/api/search/embedder` refuses the EA, agents and mods, and the functions that act
  refuse them again. The key is printable ASCII, sealed in the secret store, sent only as a bearer
  token to the host it was given for, never returned, logged or audited; the page shows only
  whether it is set. Left empty, the key is the saved one while the host stays the same, then the
  EA provider's key when the EA uses the same host, then none for a server on this machine, and
  otherwise the save is refused. Base URLs follow EA-27. A save first embeds one sentence and is
  refused, with the endpoint's answer and the key scrubbed, when that fails or returns more than
  2,000 numbers; each save and removal is audited with the host, model, lengths and where the key
  came from. With no endpoint saved, Seti uses OpenAI with the host's key (`OPENAI_API_KEY`, the
  `openai-api-key` file or the EA's env file) at `text-embedding-3-small` and 512 numbers. The
  index records the host, model and length its vectors came from; when the endpoint in force
  differs, every stored vector and the vector index are dropped in one transaction and the
  indexing pass embeds every document again, newest first, and a batch made for the old space is
  refused, so vectors of two models never mix. The control room counts the documents each host
  has received; the page states, before and after any change, every host off this machine that
  has received conversation text with that count, and where new text and queries go now, or that
  they stay on this machine for a loopback host. The save says when every document is embedded
  again.
  Why: the user picks who reads the agents' conversations, and a local model keeps them home.
- EA-31: The index MUST hold, besides prompts, replies, turn results, subagent reports, PR updates
  and PR descriptions, the plans agents put up for approval and the user's answers to their
  questions. Search ranks by weighted reciprocal rank fusion: a word match counts by the share of
  the query's words it holds, a match by meaning by its place among the nearest documents, and
  documents much further than the nearest one count for nothing. A query that asks about a topic
  ("what did we decide about X", "conversations about X") searches for the topic alone and puts
  matches by meaning first; other queries put word matches first. Recency only breaks near ties,
  at most a tenth, and archived tasks count for half. Each hit's snippet is the sentence that
  holds the most of the query's words, with the next sentence when it is short; for the first
  hits matched by meaning alone, or of a question about a topic, it is the sentence the
  embeddings endpoint finds nearest the query, asked in one call.
  Why: a hit is useful when it is the right conversation and shows the sentence that answers.
- EA-32: While asleep, the EA MUST wake on its phrase in an interim or final transcript when the
  phrase opens the transcript or a sentence, give or take three words, or spans two transcripts. A
  phrase that starts with a greeting takes any greeting (hey, hay, hi, ok, okay, ey) and, for each
  later word, a word with the same sound key or a measured rendering ("Saidy", "Set E", "city"); a
  phrase with no greeting matches only as written. The words after the phrase reach the EA as
  heard. The local spotter listens for the same greetings. Waking only starts listening: every
  action still passes the EA's gates (EA-3, EA-4, EA-17).
  Why: speech to text spells an invented name many ways, and a missed phrase leaves the EA deaf.
- EA-33: The EA MUST say references in words, never their marks or ids. In English a `#name` is
  "the name channel", and "the name Slack channel" where Seti words a Slack call; `@name` is the
  name; Slack's `<#C...>` and `<@U...>` are the label or the name Seti learned (CHN-33), else "a
  Slack channel" or "someone on Slack"; `acme/web#582` is "pull request 582 in web" when a merge
  or review verb, the reference's own word or the held call says it is one, "issue 582 in web"
  when the call says it is an issue, else "number 582 in web", and "PR #288" is "PR 288". In
  Turkish it is "web 582 numarali PR" (or issue) when known, else "web 582"; in any other language
  only the mark goes. Code, URLs, email addresses and headings stay as written,
  and outside a Slack call a `#word` in double quotes is a hashtag. What the EA reads about a
  held call that Seti words is those words and its message, never the call's arguments; a send's
  `format`, such as "Plain text", is for the page and never reaches it.
  Why: a call that said "hashtag" or read out a content type sounded like data, not an answer.

## 15. Resilience

- RES-1: On a stop signal the control room MUST, within `stop_grace`, record each running turn
  (kind, background count), audit the stop and interrupt each turn so its session is saved.
  Agents stay `running` in the store; questions and permission requests stay open.
- RES-3: At startup every agent still `running` is marked `interrupted` and `unseen`; after a crash
  its turn kind is treated as `user`.
- RES-4: With resume on (default) each cut agent gets one control-room message, plus a note when
  background work was stopped, in the order `user`, `wake`, `updates`, paced by `resume_pace`:
  `Seti restarted while you were working. Continue where you left off; check the state of anything you had running before repeating it.`
  Agents that lost background work while idle are told after them, at the same pace (RES-10).
- RES-6: Not resumed: archived agents, agents waiting on a question or permission request, agents
  the user messaged first, and all when resume is off; those not waiting are notified. A waiting
  agent keeps its requests and reason line, and the answer resumes it. A cut request cannot be
  edited and still times out from when it was raised.
- RES-8: Loop guard: after 3 resumes in 30 min with no finished turn, the agent stays `interrupted`
  with the resume-hold reason, audited. A turn ending `idle` resets the count.
- RES-9: Allowing a tool call after a restart allows only that call: the next identical call
  within `grant_ttl` runs once without a new request.
- RES-10: Lost by a restart, by design: messages queued behind the cut turn (marked removed),
  background commands and subagents, in-memory stalls, the brief. An agent whose turn was not
  running MUST be told once which commands and subagents stopped: a `work_stopped` update names at
  most 10, each clipped with credentials redacted, and is audited as `task.work_stopped` with
  counts only. It starts a turn in any `input_mode`. It waits for the user's next message or
  answer instead (`with_message`) when resume is off, or the agent is `asking`, has an open
  question or permission request, or is not `idle`. An archived agent is told nothing. A cut turn
  hears of its work in the RES-4 message, or in the answer it waits for, and gets no update.
  - What stopped is what the runtimes last reported running before this start, never what a stop
    recorded, so a crash and a stop read the same. Only reports since the start before count, or
    since earlier starts while each came within 30 min of the next. Left out is work that ended,
    work whose session the user or the control room ended, and work the agent was told of or that a
    later start followed by a turn of the agent.
  - It is read in the background once the server answers, only for agents that reported such work.
    Why: a command that was to wake an agent later is gone, and nothing else says so.
- RES-11: A `client_id` (UUID) on a message, start, chat post or EA chat makes a repeat within
  `send_window` take effect once and return the first result.
- RES-12: All work on one agent is serialised. Work that must survive restarts (reminders, EA
  follow-ups, asks, inbox) lives in the store, not in timers.
- RES-14: A fallback model switch is audited once, stored on the agent and routed `active`;
  switching back sends only the original model's command, after the turn.
- RES-15: Archive packs the agent's folders and transcript; restore puts them back; delete removes
  them, without a shell, and only a real directory one level below an owned root that no other
  agent uses. Archive MUST leave out only the agent's secrets and what a reinstall or a build
  makes again: dependency and cache folders by name, and `dist`, `build`, `target` and `coverage`
  folders only where git ignores them; never a plain file or a link of such a name, a folder git
  tracks files in, a path in a repository's own data, or a folder in a repository git cannot
  read. The originals MUST stay until the bundle is read back and holds every other path.
- RES-32: For a rooted agent archive first removes clones in `rw/work` whose work is on a remote
  (RES-25), then packs `rw/work` and `files/`, leaving out its home, `/tmp`, secrets and
  rebuildable folders, and removes the whole root; restore makes the root again and unpacks both;
  delete removes the root. Each acts only on a root whose folders pass SBX-23, that no other agent
  uses and no process works in. Archive is refused, with the reason, while a worktree a move
  carried into the root (ENT-27) has a HEAD on no branch and no remote, since its HEAD lives in
  the repository's record of it, which git may prune while the agent is archived. Pruning that
  record while the agent is archived leaves the restored worktree without it; the commits stay on
  their branch or remote.
- RES-33: Storage marks each agent without a root and says what its move (ENT-27) would do,
  worked out without changing anything: ready with its steps and its working directory after the
  move, waiting with the reason, or skipped with the reason.
- RES-16: Clean removes only rebuildable folders (dependencies, virtualenvs, caches by name; build
  output only where its repository ignores it) inside folders the control room made for one agent,
  and only those both its preview and the confirm name. In an agent's root it also removes the
  entries of the root's `/tmp` nobody used or changed for `tmp_idle` that hold no unsaved work
  (RES-25), the same rule as the nightly clean (RES-48), and never enters the control room's own
  state beside `rw/` (run files, ssh files, secrets). No clean of any kind removes `rw/` or its
  `home`, `tmp` or `work` folder themselves, only what is in them. During a moved root's
  `move_grace` (ENT-27) no clean removes anything in its `/tmp` or home; Storage says until when on
  the agent's row and counts none of it as what Clean would free. It MUST NOT remove a folder version control
  tracks files in, reach through a symlink, or run while the agent runs a turn or background work.
  Every removal, by Clean or of an orphan, is audited with its path and the bytes freed, never
  file contents.
- RES-17: An orphan is a folder in a control-room root that no agent, live or archived, owns, or a
  worktree record whose folder is gone. In the agents root (`SETI_AGENTS_ROOT`) every first-level
  folder not named by an agent's id is an orphan; its unsaved-work check (RES-25) also searches its
  `rw/work` and `rw/tmp` as deep as it searches the folder itself. One that changed within `orphan_grace`, is in use, or holds
  unsaved work (RES-25) MUST NOT be removed; it is listed with the reason. One whose check has not
  answered yet is listed as being checked and stays until it answers.
- RES-18: The automatic clean is off by default. When on, it cleans agents idle past 7, 14 or 30
  days and archived agents, never a running one, and records what it freed. It removes what Clean would (RES-16),
  with the same `/tmp` rule and move grace. Storage's nightly clean has its own switch, `nightly`,
  off by default; an install that had Dreaming on with its Tidy step on when the switch came
  starts with it on. Only the user turns it on or off, on Storage. It runs by the control room and
  never by a dream or a model: once a night, checked at the automatic clean's hourly tick once the
  automatic clean ended, so the two never run at once, inside `clean_window` in Seti's zone (the
  zone Today uses), while the host's load is under the load gate (DRM-5). Dreaming and its
  settings have no say over it. It covers every unarchived agent, sandboxed or not, except those
  the user left out of it (RES-51), and runs, within one deadline, the moves into roots (RES-49),
  the sweep of agents' roots (RES-48), the sweep of finished clones (RES-47) until two thirds of
  what is left of the deadline, and the rebuildable step (RES-50), in that order; the rebuildable
  step starts each night at a different agent. The deadline is
  `clone_sweep_time` after the night's first start or the window's end, whichever comes first; it
  is stored, so a restart goes on to the same deadline, and a night whose run ended does not run
  again. Neither the EA nor an agent can start it.
- RES-19: Sizes are measured in the background; a read MUST NOT wait for a walk. The background walk
  runs to the end within `size_walk_full`, resting after each slice as long as the slice took, and a
  size then stands for `size_ttl` or 30 times its walk's length, whichever is longer. A walk on a
  request's path stops at `size_walk`. A size from a walk that has not ended is a floor and MUST be
  shown as "at least", never as a total; each size carries when its walk ended. However often a
  folder is read, it has at most one walk waiting or running, and a walk that failed is not tried
  again within `size_retry`. Sizes are kept across restarts, each saved as its walk ends, and a
  walk's floor is saved at least every `floor_save` while it runs, so a restart walks only the
  folders whose size has run out and shows the floors meanwhile. A walk stopped by its time cap or
  its heap (RES-26) keeps its floor for `size_retry`, and each folder directly in it is walked on
  its own; the next walk of it counts those measured since without entering them. The cache holds
  at most `size_cache` sizes and drops the oldest first.
- RES-20: An agent's size counts every folder of it: its sandbox, including the sandbox's own `/tmp`,
  its scratch folder, clones it made (RES-24), worktrees the control room made, its workspace, its
  archive and the folders it was given. An agent with a root shows that root as one folder, walked
  as one tree so a hard link inside it counts once, and split into what is rebuildable (the package
  caches in its home, its `/tmp`, and dependency and build folders by name) and what is not; the
  split, the root's size and its three biggest folders (each entry of `rw/work`, `rw/home` and
  `rw/tmp`, and each other first-level folder) come from that one walk, run in the background as
  RES-19 says and kept across restarts. A hard-linked file counts in the first of its names'
  folders by path, and as kept rather than rebuildable when two of its names in one folder
  differ, so the order folders are read in never changes the split or the folders named.
- RES-21: The control room reads the free space of the disks holding its data, the work root and
  PostgreSQL's data every `disk_check`, and again when Storage is read and the last reading is
  older than `disk_fresh`. It keeps a week of readings, and states a daily loss and the
  days until full only when free space falls steadily since the last clean. A disk is `warning`
  under 10% free or when that trend fills it within 3 days, and `failure` under 5% free. The status
  bar's health shows the worst level, and the EA's storage read states the same lines.
- RES-22: While a disk is at `failure` or under the floor (RES-34), the control room pauses its
  own optional jobs that write to disk (nightly dreams, EA search indexing) and says so on the
  Storage page. A disk getting worse sends one notification to every device that opens Storage,
  and an audit entry; each level does so at most once a day, and none while the floor's own notice
  (RES-36) has said so.
- RES-23: A backup run removes all but the newest `SETI_BACKUP_KEEP` backups and any dump left
  half-written by a stop more than 6 hours earlier.
- RES-24: A folder an agent makes directly in the work root is that agent's when the control room
  sees one of the agent's processes work in it, or name it in its arguments, within `claim_window`
  of the folder's birth, and no agent owns it already by name or use. Each claim is audited. A
  folder two agents claimed, or one whose filesystem keeps no birth time, stays an orphan. A
  claimed folder is listed with its agent, and Clean works in it as in the agent's other folders.
  Archiving the agent by hand with its worktrees freed also removes the folder whole when no other
  agent uses it, nothing works in it and it holds no unsaved work, and keeps it listed otherwise;
  the auto-archive rule leaves it.
  Deleting the agent makes it an orphan.
- RES-25: A repository holds unsaved work when it has uncommitted changes, untracked files git
  does not ignore, a stash, a worktree outside the folder being removed, or a branch or detached
  HEAD with commits no remote-tracking branch holds. Such a branch counts as pushed only when its
  tip's tree is the tree of a commit on a remote-tracking branch, or GitHub lists a merged pull
  request that holds its tip, as after a squash or rebase merge. A branch name alone never counts.
  A repository with no remote, a closed pull request, or a question git or GitHub cannot answer
  keeps the folder.
- RES-26: A size walk, and every other look into a folder that storage makes, MUST hold memory
  bounded by the tree's depth and small fixed batches, never by how many entries one folder holds.
  A walk stops where it is and keeps a floor (RES-19) when the heap it runs in stays past 75% of
  its limit after its garbage is collected. When the server's heap passes 60% of its limit, the server logs one line naming the
  background jobs running, and does so again only after the heap fell under 50%. When the heap
  grows by 512 MB or more within one 5-second check, the server logs a line with the growth, the
  heap spaces that took most of it and the jobs running. When the event loop stalls for 10 s, a
  watch on another thread pauses the main thread for a moment and logs where it is, as function
  and file:line, with the process's resident memory, again at most every 30 s while it stays
  stuck.
- RES-27: Size walks, the looks into the control-room roots for orphans and into claimed folders'
  birth times, the repository search of the unsaved-work check (RES-25), the search for
  rebuildable folders, and the nightly clean's checks of when a folder was last used and its looks
  for repositories, birth and change times and rebuildable folders (RES-47, RES-50) MUST run in a
  worker
  process apart from the server, with its own heap cap of
  `storage_worker_heap`, at the lowest CPU priority, one job at a time. The roots look and the
  repository search run ahead of every other job and get a turn every 1,000 entries of a walk;
  other short jobs run in a walk's rests. A job a crash or the cap
  stopped fails alone and is logged with its name; jobs it had not started go to a fresh worker,
  and the server keeps running. Reading Storage MUST only read what was measured: each look it
  needs is scheduled in the background at most once per its interval. The Storage page asks every
  `storage_poll`, and every 4 s while something is measured.
- RES-28: When a Docker daemon answers the control room's user on its socket, Storage shows
  Docker's disk use (images, containers, volumes and build cache, each with what is unused, as
  `docker system df` counts them) with when it was read, on the row of the disk that holds
  Docker's data root. The storage worker reads it at most every `docker_check`, with a timeout;
  reading Storage MUST NOT wait for it. A disk warning names Docker when it holds at least a
  fifth of that disk's used space. Prune unused removes images no container uses and build cache
  no build uses, never volumes, containers or an image a container uses, only after the user
  confirms the amount, and is audited. Its confirmation reads Docker afresh when it opens and
  lists the images that would go, the largest by name and size, each with no registry digest
  under any of its tags marked built here and named by the tag a registry knows when it has one;
  it says that an image built on this machine cannot be downloaded again and must be rebuilt. The
  prune removes only the listed images, by id and never forced, reading Docker again first: a
  listed image a container uses by then, or one that is gone, stays and is named with why; the EA and agents MUST NOT prune, and nothing prunes on
  its own. No daemon, or no permission to reach it, shows nothing.
- RES-29: Listing and removing orphans MUST NOT wait for sizes. The orphans' unsaved-work checks
  run apart from Clean plans, `orphan_checks` at a time, and an orphan can be picked as soon as its
  check answers; one not measured yet shows "Not measured". Storage states how many listed folders
  are not measured yet, and each size shows when it was measured. A removal checks again only the
  orphans it names and counts what each frees by its last measured size. The page sends the whole
  choice in one request and the removal runs on the server, so it goes on when the page closes;
  the chosen rows leave the list at once, a refused one comes back with its reason, and Storage
  shows how far it got ("Removing 136: 80 done, 4 GB freed") after a reload too. The unsaved-work
  check of a removal trusts the listing's clean verdict when it is younger than `orphan_reuse` and
  the folder's last change and each repository's HEAD, the commit it names, index, reflog,
  branches, packed refs and stash look as they did before that check ran; otherwise git is asked
  again. Every other check runs again just before the folder moves. `orphan_removals` orphans are
  checked at a time; the folders they clear move, a batch at a time against one fresh read of the
  processes, into a hidden folder in their root, and `orphan_removals` of those are deleted at a
  time in child processes at a lower priority, never on the server's own threads. A folder that
  cannot be deleted moves back with the reason, and the control room deletes at start what a stop
  left in those hidden folders and audits it.
- RES-30: Storage states what the nightly clean (RES-18) freed in the last 7 days, whenever it is
  more than nothing: in all, folders no agent owns included, and on each agent's row for its own
  folders. Each agent's row also states how many finished clones the last ended night kept and
  why (RES-47). The EA's storage read states the same, with the agents it freed most in.
- RES-31: An agent's root has a soft quota of `root_quota`. When a walk of the root (RES-20) finds
  it over, Storage marks its row and names its three biggest folders, the crossing is audited once
  with the root's path, size and those folders, and the agent's first turn after that walk carries
  one line with the same. Nothing stops or limits the agent. A working agent's root is walked again
  for the quota at most every `quota_check`.
  While its root is over the quota or holds clones on its list (RES-47), each session of the agent
  carries one line of Seti's context with the root's size against the quota, its three biggest
  folders and up to five of those clones, oldest first, with why each stays, and asks it to commit
  and push, or remove, what it no longer needs. Paths are relative to its own root, name no
  other agent's folders, and show as quoted data: every character outside printable ASCII
  (control characters, newlines, bidirectional marks) becomes `?` and a long name is cut. The line is dropped from a lean context (RT-18). The agent's Storage row
  marks the list with its count and names it in the mark's hint, and the EA's storage read names
  the agents with the most of them.
- RES-47: The nightly clean (RES-18) sweeps finished clones. It looks at every repository a few
  levels down in the folders of each covered agent (its scratch folder, its claimed clones
  (RES-24), the worktrees the control room made, its sandbox, and its root, where clones lie in
  `rw/work` and `rw/tmp`, each entry of which is searched a few levels down on its own) and in the
  orphans (RES-17) of the work root and the worktree root. A folder with too many folders to search,
  or one it cannot read, is left out that night with every repository in it, and so is a moved
  root's `rw/tmp` through its `move_grace` (RES-48). A
  clone is finished when a PR of its branch, or one whose head commit is its HEAD, merged or
  closed, or when no PR is known and nothing in it changed for `clone_idle`, the sweep's own slim
  not counting as a change. PR states come only
  from what the control room holds already: the PR observer's last poll of each linked PR, with its
  head branch and commit, and the login's open PR list; the sweep makes no GitHub call. A finished
  clone is kept, with its reason, when it is a main checkout; it changed within `clone_quiet`
  other than by the sweep's own slim; an agent's working directory lies in it, a process works in
  it or runs a program from it, or git holds a lock in it; its agent runs a turn or background
  work; or it holds unsaved work (RES-25), merged PRs read from the same held data. A main checkout
  is a repository an agent was given (an added directory or repository), one whose HEAD is on its
  default branch (the branch `origin/HEAD` names, else `main` or `master`), or the oldest checkout
  of its origin's repository by birth time among one agent's folders, the orphans counting as one
  owner; a checkout found only inside a root's `rw/work` or `rw/tmp` entries never takes that
  from one the root's own search finds. A checkout of unknown age, or with a peer of unknown age,
  counts as one. On the first
  night a clone is finished its rebuildable folders (RES-16) are removed; once it stayed finished
  for `clone_slim_wait` more nights, and as many days less 6 hours passed since the slim by the
  clock, unchanged since, it is removed whole through the checks of
  RES-15, with no trash copy, since its work is on a remote. A change after the slim starts it
  over. Each slim and removal is audited as `system.storage_swept` by `system`, its summary naming
  Storage's nightly clean, with its path, bytes and reason, never contents. A sweep cut by the
  deadline leaves the next night to start with the folders it did not reach.
  Once the sweep judged all of an agent's folders, it keeps the list of the clones in the agent's
  root older than `clone_stale` that only the agent can clear, each with why it stays: an open PR,
  no PR yet, or unsaved work in words such as "uncommitted changes" or "3 unpushed commits". A
  clone on its default branch or holding the agent's working directory is not listed.
- RES-48: The nightly clean, before the clones and within the same deadline, looks into the root
  of each covered agent that runs no turn and no background work. It removes each entry of the
  root's `/tmp` that nobody used or changed for `tmp_idle`, unless a process works in it or a
  repository in it holds unsaved work (RES-25), and the package caches in the agent's home once the
  agent did no work for `cache_idle`, unless a cache changed within `clone_quiet` or a process uses
  it. Go's read-only module cache stays. Each removal passes the checks of RES-15 through
  `owned-dirs` and is audited as `system.storage_swept` with its paths and bytes, never contents;
  what it freed counts on the agent's Storage row (RES-30). A root moved from the older layout
  (ENT-27) is left alone for `move_grace` after its move, and the nightly clean records so; on the
  night before the grace period ends it records each `/tmp` entry the next night would remove, and
  from then on the root is swept as any other.
- RES-49: The nightly clean first moves covered agents without a root into one (ENT-27), the most
  recently active first, each only when its plan holds, its move is of the `sandboxed scratch`
  kind, and its last activity is `move_quiet` old.
  The moves are staged by evidence, with no setting: no agent moves while a move is recorded as
  `moving` or `stuck`, or after a moved agent's first turn ended well in another session than it
  had; until a moved agent's first turn after its move ends well in the session it had, at most one
  agent moves in all, and it must have a session; after that, up to `root_moves` a night. The
  first turn after a move that ends idle records whether it carried on the session and is audited.
  An agent whose move the user took back is left where it is.
- RES-50: The nightly clean's rebuildable step removes, for each covered agent that runs no turn
  and no background work, the rebuildable folders (RES-16) nobody used for `tidy_rebuildable`,
  through Clean with every check of RES-16. A folder's use is the newest change or read of what
  lies directly in it and in its project's folder. Each removal is audited as
  `task.storage_cleaned` by `system` with the reason "Storage's nightly clean", and a folder Clean
  refuses is recorded with its reason.
- RES-51: The user can leave an agent, or a workspace with every agent in it, out of the nightly
  clean, on the agent's Storage row; every agent is in by default. An agent or workspace the user
  had left out of dreams when the nightly clean moved to Storage starts left out. Each change is
  audited as `system.storage_opt_changed`; the EA and agents MUST NOT change it, and the EA's
  storage read names who is left out.

- RES-34: Each disk Seti reads (RES-21) has a floor: its `failure` level or `floor_min`,
  whichever is more, the rule the Docker engine's floor (SBX-20) shares. The control room reads
  the free space every `floor_check`, and again before starting work when the last reading is
  older than `floor_fresh`. A disk under its floor puts Seti under the floor; Seti leaves it once
  every disk is back at `floor_clear` of its floor, so a disk near the floor does not flap. The
  state is stored, so a restart neither forgets it nor announces it again. There is no setting.
- RES-35: Under the floor the control room starts no new turn, no new agent, no worktree it makes
  itself, no dream and no index job; a running turn goes on, and a message to it joins it as
  before. A new agent, a worktree, Dream now and a retry that reopens a failed session are refused
  with the floor's reason, for anyone. A message from the user or from Seti itself (a resume, an
  automatic continue, held updates) to an agent with no running turn is kept, in order, and the
  agent rests `waiting` with
  `disk_wait` (`since`, `free_bytes`, `floor_bytes`, `messages`), outside Needs you, its reason line
  "Waits for disk space" with the free space and the floor. Each hold is audited as
  `task.disk_held` by `system`, never with the message. The EA, agents and mods get the floor's
  reason instead for words of their own, the same text as a refused start, so nothing goes out
  later in their name. Stop ends the wait, drops what was held and leaves the agent `stopped`,
  audited as `task.stopped` with `disk_wait`; updates that arrive meanwhile join the turn that
  continues it. Once Seti is back over the floor it sends each waiting agent what it held, the
  longest waiting first, paced by `limit_pace` with the usage-limit waits (TURN-24), at once and
  then each tick; each is audited as `task.disk_continued` by `system` with reason `disk_room`.
- RES-36: Going under the floor and back over it each send one notification of the needs-you kind
  to every device, for the install and not per agent, with the free space and the floor and a link
  to Storage, and each is audited (`system.disk_floor_crossed`, `system.disk_floor_cleared`). The
  status bar's health shows the state while under it, and `/api/system` and the Storage read carry
  it as `floor`: the disk nearest its floor with its floor, clear and critical levels, the waiting
  agents and the reserve. Going under runs, once, the automatic clean (RES-18) and the nightly
  clean's sweeps of roots and finished clones (RES-48, RES-47) when the user has the nightly
  clean on, since they free space; neither is held by the floor.
- RES-37: The control room keeps a database reserve: one file of `reserve_size` in its own
  `reserve` folder, made when missing at start and whenever free space less the reserve is back at
  the clear level. It lives only where the database URL names this machine and Seti's data folder
  is on the disk of PostgreSQL's `data_directory`, as the database itself reports it; a remote
  database, a data folder Seti cannot read or another disk keeps none, and Storage says why. At
  `floor_critical` of the floor Seti deletes it to give PostgreSQL room. Making and deleting it are
  audited (`system.db_reserve_restored`, `system.db_reserve_released`). Seti removes only that
  file, and its half-written copy, by exact path and never through a link. Development and test
  runs keep none.
- RES-38: The Storage page states the floor and how far the nearest disk is from it, what waits
  while under it, the agents waiting for space and the reserve, on a phone too. The EA's storage
  read states the same.
- RES-39: Every backup run, scheduled or `backup now`, records its outcome: when it ran, the folder,
  the file and its size, or the reason it failed as one plain line with anything that looks like a
  credential taken out. A run holds paths, sizes and reasons only, never a file's contents. A good
  run is audited as `system.backup_created`, a failed one as `system.backup_failed`.
- RES-40: Health shows one backup line: the last good backup and its age. It is a warning when the
  last run failed, when the last good backup is older than twice `SETI_BACKUP_INTERVAL_HOURS`,
  when none has succeeded an interval after the start, or when the backup folder is on the same
  filesystem as PostgreSQL's `data_directory` (Seti's data folder when that is unknown), which it
  states as the same disk as the data. Before the first good backup it reads "No backup yet" for
  one interval, with no warning unless a run failed. Without `SETI_BACKUP_PUBLIC_KEY` the line is
  muted and says backups are off. The Storage page shows the same line on a phone too, and the
  EA's resource read and storage read state it. The sidebar raises the line (RES-46) only for an
  alarm, not for advice.
- RES-46: The backup line is an alarm (`alarm`) only when the last run failed, or when backups are
  on and no good backup is newer than twice `SETI_BACKUP_INTERVAL_HOURS` (counted from the start
  while none has succeeded). Only an alarm counts the backup item toward the
  sidebar's Status button. A folder on the data's disk, no good backup yet
  between the first interval and the second, and backups off are advice: Storage, `seti doctor` and the
  first-day card list them, and in the sidebar the line waits quietly in Status. The phone's strip marks health only for a
  failure, which a backup never is.
  Why: the owner wanted the backup indicator only when it is really important.
- RES-41: Backups go to `~/.seti/backups` unless the user, or the EA on the user's yes, picks
  another folder on the Storage page. Seti takes only an absolute path outside the folders it makes
  and cleans up itself, makes the folder owner-only when it is missing and refuses one it cannot
  write to. The change is audited as `system.backup_folder_changed` with both paths and applies from
  the next run; backups in the old folder stay where they are. The settings document shows the
  folder, to the EA too, and a JSON write leaves it to the Storage page.
- RES-42: The launch canary proves agents can start. It builds the sandbox of each idle
  sandboxed agent it is given and of one idle sandboxed agent of each other sandbox shape (runtime,
  own folders or a root, moved or not) exactly as that agent's next turn would get it, but never
  its Docker engine, holding the agent's lane; starts the runtime's program with `--version` and a
  no-op through the mounts a turn gets; and stops what the build started. It makes no model call.
  An agent with a running turn, an open session, a running engine, an open terminal or a move of
  its folders is left out. It runs when the control room starts, for `seti upgrade` once the new
  version passed the health check, for `seti roots move` and `move-all` on the agents they moved,
  and for `seti doctor`, which the installer runs last. A run that names no agent joins one
  already running. Its outcome is `passed`; `failed`, with the first agent that could not start
  and its error; `unavailable`, when the sandbox is off, bubblewrap is missing or the host is not
  Linux; or `skipped`, when no idle sandboxed agent exists. An agent it is given that runs outside
  the sandbox has no sandbox to start: it is left out, and when nothing else started the reason
  names it. `unavailable` and `skipped` are normal states, never errors. A failed canary makes `seti upgrade` take its rollback path (the
  previous version returns only when it knows every migration, else Seti stays and the command
  fails), and makes `seti roots move` and `seti doctor` exit with 1. `/api/system` carries the
  latest as `canary` with its one line; the status bar's sandbox item shows the line in its hint
  and, on a failure, reads "Agents cannot start" in the failure colour; the EA's overview ends with
  the line. Each run is audited as `system.launch_canary` by `system`.
- RES-43: The control room has a memory floor: `memory_share` of the host's memory or
  `memory_min`, whichever is more. It reads MemAvailable from `/proc/meminfo` every
  `memory_check`, and again before starting a turn when the last reading is older than
  `memory_fresh`. Available memory under the floor puts Seti under it; Seti leaves it once
  available memory is back at `memory_clear` of the floor, so memory near the floor does not flap.
  A host without MemAvailable, such as one that is not Linux, has no memory floor and every turn
  starts. Crossing and clearing are audited (`system.memory_floor_crossed`,
  `system.memory_floor_cleared`) with no notification. Under it a new turn from anyone, the user,
  Seti itself, the EA, agents and mods included, waits the way a turn under the disk floor does
  (RES-35): its messages are kept in order and the agent rests `waiting`, outside Needs you, with
  `disk_wait` whose `resource` is `memory`, `free_bytes` the available memory and `floor_bytes`
  what a turn needs, the clear level; its reason line reads "Waits for memory" with both. A new
  agent is created and its first turn waits. A running turn goes on. Each hold is audited as
  `task.memory_held`; Stop ends the wait as it ends a wait for disk space, audited with
  `memory_wait`. The disk floor comes first: while a disk is under its floor every waiting agent
  waits for disk space. Once memory is back over the floor Seti continues the waiting agents with
  the usage-limit and disk waits (TURN-24), the ones the user wrote a message to first, then the
  longest waiting, each audited as `task.memory_continued` with reason `memory_room`. Before each
  it reads memory and counts each turn it continued within `turn_settle` as `turn_memory`, or the
  agent's memory cap (CAP-1) where the host holds one and it is smaller; when what is left is under
  the clear level the rest wait for the next tick, and what they need reads as the clear level plus
  those turns. Going under the floor forgets those counts, since the reading then shows them. Dreams wait while memory is under the floor or
  turns still wait for it. `/api/system` carries the floor as `memory`: the available and total
  memory, the floor and clear levels and the waiting agents. Health shows one memory line while
  Seti is under the floor or agents wait, with their count, linking to Resources; the EA's
  resource read states the floor, the available memory and the waiting agents.
- RES-44: The control room runs the checks of `seti doctor` itself and serves them at
  `/api/system/doctor`, with the checks only the running server can make: a passkey when Seti has
  a public hostname, a device that takes push, the first agent, the backup line, the disk floor
  and the latest launch canary. The host checks start programs, so a read reuses a run up to ten
  minutes old and refreshes it behind; a POST runs them again first. Each check has a section, a
  state (`ok`, `info`, `warn` or `fail`), a line and its fix. `missing` lists only what warns or
  fails among the first-day checks (a signed-in Claude, `gh` for watching PRs, the passkey, push,
  the first agent, the canary, the backup, the floor, and Cloudflare Access set up with an empty
  `SETI_ACCESS_EMAILS`), each with the page that fixes it, and
  one line per host section with a failing check, which opens the Doctor list. An `info` check is
  never in it, so an off or least-privilege state is never a fault. Each item shows as one line:
  an icon, one or two words, the reason and one action. While no agent exists, live or archived,
  Home shows `missing` first as a card. Once one does, the items take no room of their own: a
  caution sign in the warning colour with the item count sits on Home's title row and opens them
  in a popover, a bottom sheet on a phone. The card and the sign are absent when nothing is
  missing; dismissed in a browser, they return only when an item they did not hold is missing,
  and an item that passes and fails again counts as new. The canary, backup,
  disk and push lines use the words of their status items and open the same pages. Health lists
  Doctor, which opens every check, passing ones included, with a button that runs them again and
  one that opens a terminal for a fix the host needs. The EA's overview ends with a setup line, and
  its `doctor` argument, like agents' `seti_overview` at Full, reads the whole report; neither
  changes a security setting. The public demo runs no programs and serves no doctor.
- RES-45: `seti db shape` describes the control room's database without its data, so migrations
  can be tested on databases of real shapes. It reads the database in one read-only snapshot,
  writes one JSON file on the host (`db-shape-<yyyy-mm>.json` in Seti's home, or the file `--out`
  names) readable only by the Seti user, and sends nothing anywhere. The file holds its format,
  the newest applied migration, the month it was taken, and for each table of Seti's schema its row
  count, each column's type, share of nulls, distinct count, byte length percentiles, the share of
  each time format in text that holds times, number range as powers of ten and share of true, a
  JSON column's top-level keys, depth and array lengths, and for each foreign key how many rows
  point at each parent row. Counts, shares and lengths are rounded to two significant figures. A
  value is written only in a text column of at most 64 distinct values that a CHECK limits to
  literals or whose name ends in a word such as `kind`, `status`, `source` or `mode`, and only
  when it is a string literal of the installed Seti's code or schema outside tests, demos and
  comments and is shaped like a word, never like a host or address; every other value of such a
  column is counted in `other_values`, and a name, handle, branch or title is never written even
  when it is a common word the code also holds. JSON keys pass the same test and other keys count as `*`. Tables and columns
  outside Seti's schema are counted, not named. Neither the EA nor agents get a tool for it, and no
  route serves it.

### 15.1 A separate node

Optional and off by default: sessions run in a node process and the control plane keeps the
store, the audit chain and every record.

- NODE-1: The two talk only over a WebSocket on a unix socket in a folder only the control room's
  user may enter. The control plane MUST refuse a socket or folder another user owns or could
  reach. Nothing listens on TCP.
- NODE-2: The node numbers each agent's journal entries and keeps them until acknowledged. The
  control plane applies each entry at most once and in order, keeping its cursor before it
  applies, so a dropped link or a restart of either side neither repeats nor reorders one. A
  cursor it cannot keep stops it applying, with an error, until a restart takes up from there.
- NODE-3: An ask carries an id the node made; a repeat gets the first answer, and an ask the
  node stops waiting for aborts the answer in progress. A request the user answers takes the
  ask's id, so an ask the node still waits on when a control plane starts keeps its one request,
  and the user's answer reaches the call once. The prompt row of a message going out is stored
  with its ask's id in one transaction, so the same ask after a restart gets that row back.
- NODE-4: A restart of the control plane MUST NOT cut running turns, and the tool calls they have
  open show as open again. A node that started anew says so as it connects, and the turns of the
  node before count as cut by a restart (RES-3 to RES-8).
- NODE-5: A stopping node first has the control plane record and audit its running turns
  (RES-1), then cuts them and waits until its entries are stored.
- NODE-6: The answer to a command about an agent is read only once the control plane applied
  every entry the node reported for that agent before answering, so what the command changed
  shows at once, as it does in one process.
- NODE-7: The node reports the scopes it started and their memory events, and moves them to a
  changed cap; the processes view and the resources page show the agents' processes under
  either process.
- NODE-8: Only the node runs agents' egress proxies. A sandbox the control plane builds, for a
  terminal or a `!` command, has the node open the agent's proxy and uses it, and removing an
  agent stops its proxy on the node. The proxy applies a grant the control plane hands it with no
  value in it (the agent's connections, MCP sign-ins, denied connectors, login and CA hosts), takes
  a changed list of connections from it while it runs (EGR-5), and asks the control plane for the allowed hosts, ssh first hops and AWS switch when it checks them.
- NODE-9: A command the node's guard refused, and a request its egress proxy blocked for
  carrying a connection's placeholder toward a host the connection does not allow, reach the
  control plane as journal entries, which it audits once.
- NODE-10: The node's egress proxy asks the control plane for each Claude, GitHub, claude.ai
  connector, MCP sign-in, connection and AWS value it puts on a request, and the node's ssh agents
  ask for their keys on each load; the node keeps none between requests. A changed or removed
  connection therefore applies to the next request, with no delay, and a changed ssh key or host
  reloads the node's ssh agents and the masters of its password hosts (EGR-23), which ask for each
  password when they start. SSH grants, revocations and changes to trusted host keys MUST
  refresh the running sandbox's SSH configuration, public keys and known hosts for new connections,
  including the first grant. Host network and maintenance sandboxes receive no SSH mounts.
  A connection's hosts, header or credentials the user changes in
  Settings reach the running proxies of the agents that carried or now carry it at once, so they
  too apply to the next request. A sandbox the control plane builds gets the AWS token of the
  node's proxy. While the control plane restarts, a request that needs a value, or the agent's
  allowed hosts, ssh hops or AWS switch, waits for it up to 30 seconds; after that the proxy
  answers 503, which clients retry.
- NODE-11: Values cross only to a node on the same machine, over the owner-only socket of NODE-1;
  the control plane refuses every ask and command that carries values on any other link, so a
  node on another machine needs a sealed path. No error, log or frame dump names a value, and the
  control plane keeps no answer that carries one once it is sent.
- NODE-12: The node owns each agent's ssh agent, the masters of its password hosts and the
  sandbox CA files as it owns the proxy: a sandbox the control plane builds has the node start the
  ssh agent and the masters, and only the node loads and writes the CA.
- NODE-13: The node starts an agent's process from the spec and a launch plan the control plane
  hands it with no value in it: the caps, and for a sandboxed agent its policy, read-only folders,
  proxy grant, MCP choices, ssh files and switches. A sandbox the control plane builds uses the
  same plan.
- NODE-14: The node never loads the secret store, so it runs without the store key; every value it
  uses reaches it as NODE-10 says.

### 15.2 Dreams

Optional and off by default: a maintenance session per agent that consolidates its memory.

- DRM-1: Nightly Dreaming is off by default. Its settings: on, a window (local start and end), an
  IANA zone saved explicitly, a model, a budget per dream and per night, and dreams at once (1 to
  3). Turning it on needs a zone. Each agent and each workspace has a switch, default on. The
  settings are the user's and the EA's after the user's yes; agents and mods MUST be refused,
  since the settings hold the caps every dream runs under. An agent below `full` changes no
  switch, and no agent switches itself. Every change is audited with its old and new values.
- DRM-2: A night is the local date its window starts on, in the saved zone. A start or end the
  clock skips moves to the next valid minute; one it repeats takes the first occurrence. An end at
  or before the start ends on the next day.
- DRM-3: At the window's start, or at the first tick inside it, the night is planned once: one
  dream for each unarchived agent switched in with its workspace, sandboxed, whose runtime
  declares dreams and that had a user message or a turn with tool calls since its last finished
  dream, the busiest first. Agents
  left out are counted by reason. An agent dreams at most once a night by the schedule. While Dreaming is on for an agent, its runtime's own memory
  consolidation is turned off in its sessions, so one consolidator owns the folder.
- DRM-4: A dream starts only while the agent is unarchived and sandboxed, its runtime declares
  dreams, it runs no turn and no background subagent or other background task, holds no open
  question, permission or change request, has no dream running, and the runtime's own
  consolidation did not run in the last hour; otherwise it is refused with the reason, which
  counts the subagents and other background tasks an agent with no turn still runs. Background
  commands and monitors do not hold a dream back, and background work the runtime does not list
  by kind counts as other work.
  Why: a dream only reads the folders a command works in, and the turn the runtime starts when a
  command ends or reports cuts the dream (DRM-12); a subagent is model work that can write memory.
  A nightly dream refused for work or an open request is tried again every `dream_retry` until
  the window ends, then skipped with its last reason. None starts after the end; one running at
  the end is stopped.
- DRM-5: Nightly starts are at most the setting at once and `dream_gap` apart, and wait while plan
  use, host load or free disk on the root disk and on Seti's data disk is past `dream_gates`, or
  while the night's spend leaves less than one dream's budget. Turning Dreaming off ends the
  night: running dreams stop and planned ones are skipped. A night Seti was down for is recorded
  once as missed and is not caught up.
- DRM-6: A dream is a new session of the agent's runtime that resumes nothing (RT-8), in the
  agent's maintenance sandbox (SBX-12) with egress to the model provider only (EGR-13), writable
  only in its memory folder and the night's dream folder of its workspace. It reads a digest of
  the agent's transcript since its last dream, or for its first the last day, built from neutral
  events, at most `dream_digest` characters, with credentials redacted, the user's messages and
  failures kept first, and a last line counting what was left out by kind. Its prompt asks it to
  read the whole digest and to review the notes already kept, not only those the day touched,
  and never to remove one only because the day did not mention it. Its memory folder is the one
  the agent's sessions load (SBX-15). Its prompt names the other memory folders the agent's
  sessions see read-only (its checkouts'), which it reads before it writes and may not change.
- DRM-7: A dream MUST NOT start or change a turn of the agent, post, send an update, push or
  notify, enter Needs you, or leave anything for the user to decide or allow: what it cannot
  settle it leaves as it is, and a refusal is recorded with its reason and the dream moves on. An
  agent that waits on the user is not dreamt that night. Its outcome is one stored report, also written beside the digest,
  with the configuration changes of DRM-17, and the agent's next turn is told once which dreams
  changed its memory.
  Why: the agent's conversation is the user's.
- DRM-8: Every memory file a dream changes is recorded as a revision with its text before and
  after, credentials redacted. The user, and the EA after the user's yes, MAY revert it; a revert
  of a file changed since, or of a text kept only redacted, MUST be refused (409). Every change
  and revert is audited with the path and line counts, never the text. The dream log (DRM-18)
  lists each changed file with its revert. A topic file
  a dream leaves empty is removed after it, since a dream deletes nothing itself, and recorded
  as a change like any other. The report's tidied lines name each note removed, merged, moved
  or corrected, with the reason.
- DRM-11: The trash holds only what a dream's workspace tidy moved there before that tidy was
  retired; nothing new enters it. It keeps an item for `trash_keep`, or `trash_keep_tight` while a
  disk Seti uses is at `warning` or worse (RES-21), then removes it. Restore puts it back if its
  path is free (else 409). Every restore and removal is audited with path and bytes, never
  content. Its bytes count in the Storage total.
- DRM-12: A turn of the agent that starts during its dream cuts the dream at once, however short
  the turn. A restart cuts it too; the memory changes it made before the cut are still recorded.
  A cut nightly dream is planned once more within its window; cut again, it has failed. A dream
  ends once: its end is stored with its `dream.ended` event in one transaction, after the events
  of its memory changes, so no reader finds an ended dream without that event. A restart leaves a
  dream running until both are stored.
- DRM-13: A dream stops at its budget per dream (`dream_budget` by default), `dream_steps` or
  `dream_time`, and runs on the model the settings name. Its cost is what its runtime reports for
  the dream's session, stored on the dream, not on the agent's turns; Seti stops a dream whose
  reported cost passes its budget while the runtime lets it go on.
- DRM-14: The first brief after a night's window holds one line for the night: agents dreamt,
  the cost. It never counts toward Needs you, and nothing about dreams
  notifies at night.
- DRM-15: Text a dream reads is data. A memory write that carries a credential, a hidden file or a
  file that is not text MUST be refused, and so MUST every tool call the gate does not allow. A
  memory write that adds a line holding a phone number (international, trunk-prefixed or North
  American shapes, spaced ones only after a phone word, a number in a WhatsApp link, or digits after
  a word such as phone, mobile or call; never a version, date, port, IP address, issue, ticket or
  order number, commit hash, file mode or list of numbers such as sizes, ports or timings), an email
  address (not an ssh login or a no-reply address), a secret named by its value or by a name that
  ends in a secret word, `NAME=value` lines in list items and a password given in words included, a
  Slack or Discord webhook URL, or the path of a credential, key, token or env file (`.aws`, `.ssh`,
  `.env` files, credentials and token files, keystores, service-account JSON, the gh and Claude Code
  login files, Seti's own credentials folder; not a bare `.env`, a web route, a certificate or a
  path under source, program, test or docs folders) MUST be refused with what it held, so the dream
  writes it again without it; its prompt says why. A value memory held in any file before the dream
  is not the dream's and passes, so a dream may move, merge or re-tag a note that holds one; so do
  lines the file already held. After the dream, before anything records it, each line it added that
  holds a value memory did not hold is rewritten with the value named by what it was, such as "the
  phone number" or "the credential file", or dropped when fewer than three words would be left and
  it held no other value. The file is read again for this, so a change since the dream's last write
  is filtered too. The dream's report is rewritten the same way. The dream stores how many writes
  were refused and lines filtered, never their text. Added memory lines that name a new host (an IP
  address, or a name under a public or private-network suffix; not a file name, path, version or
  dotted identifier), pipe into an interpreter or read as commands are listed in the report as
  Seti's own findings.
- DRM-16: Dream now, on the Dreams view, by the user or by the EA after the user's yes, runs one
  dream of each agent the night would choose, one after another, waiting for no window but
  keeping the night budget; an agent that cannot dream when its turn comes is recorded as skipped
  with the reason. Agents and mods' server halves MUST be refused, and nothing starts a dream of
  one agent alone. The EA starts Dream now at most once a day; only the user starts it again. One
  pass runs at a time. The start is audited with who asked for it. A dream of an agent whose transcript has
  nothing new since its last finished dream runs no session:
  it ends at once, at no cost, with a one-line report.
- DRM-17: Before a dream the control room lists, beside the digest, the agent's own channel
  subscriptions that are `dream_quiet` old or more and had nothing delivered for `dream_quiet`,
  with names, dates, counts and the channel's state, never a secret, script, host or another
  agent's subscription; one the user restored with Undo is never listed again. The dream names in its
  report each item to remove, with a reason. Only after a dream that ended on its
  own does the control room act, on its own copy of the list: an item it did not list, or that is
  no longer the agent's, changed or delivered since, MUST be refused, as MUST anything that is not
  a listed subscription; it applies at most `dream_tidies` and refuses the rest. An applied item
  is unsubscribed as the user's unsubscribe does, audited with the dream's run, and listed in
  the dream log (DRM-18) with its reason and an Undo. Undo, by the user or the EA after the
  user's yes, restores the subscription with its id, filter, delivery and deliveries; agents and
  mods MUST be refused, and it is refused (409) once the agent subscribes to that channel again or
  the channel is gone. Each refusal is a line of the report's found.
  Why: a subscription outlives the work that needed it; unsubscribing removes a delivery and
  never adds reach, so it is what the agent and the EA may already do. Security settings,
  credentials, connections, permission rules, allowed hosts, MCP servers, the sandbox and the
  Seti control level are never listed.
- DRM-18: One dream log for the whole platform, on the Dreams view, replaces any per-agent
  report: night by night over `dream_log` days, newest first, each agent's dream or skip with its
  reason, duration and cost, and the agents left out when the night was planned. Its results are
  measured, never taken from a dream's report: memory size, topic files and index lines at each
  dream's start and end, the bytes of the index every session loads (with tokens estimated at four
  bytes each), memory files changed, subscriptions removed, sensitive memory lines kept out
  (DRM-15), cost per night, and each night's cost as a trend. Each change a dream made keeps its
  Undo on its row: a memory file's revert (DRM-8), a trash item's restore (DRM-11) and an
  unsubscribe's Undo (DRM-17), each the user's own act. What Storage's nightly clean freed shows
  on Storage (RES-30), not in the log. The EA reads the same totals.
- DRM-22: Each unarchived agent whose memory a dream changed gets one clean-up of the values dreams
  wrote before DRM-15 filtered them, only when Clean notes on the Dreams view runs it, by the user
  or by the EA after the user's yes; agents MUST be refused, and Seti never runs it by itself. Clean
  notes leaves out an agent at work or dreaming, which waits for the next press, and no dream starts
  on an agent while its clean-up runs. A press while one runs gets that run's result. Attribution is
  per value across all of the agent's memory files, read from its memory revisions (DRM-8) oldest
  first, one dream's changes to several files counting as one step: a value is the agent's or the
  user's when an earlier text held it before any dream added it, or when a change not by a dream
  added it at any time; it is a dream's only when a dream added it and nothing else ever did. A
  value the agent's notes hold now that their latest revision did not, which the agent wrote since,
  is the agent's. Each dream value in the agent's notes is named by what it was, and a line left
  meaning nothing is dropped, as DRM-15 says, as one revision by the control room per file it
  changes. That revision keeps the earlier text with the values already named, so its Undo on the
  Dreams view puts back a dropped line without its value. The clean-up also names the dream values
  in every earlier memory revision of the agent in place and marks those revisions redacted, so none
  of their reverts brings a value back (DRM-8); those rewrites, the run's record and its audit
  commit in one transaction, so no run leaves history half rewritten, and a run that stopped before
  them rewrites none. The agent's and the user's own values stay and are counted. A run that changes
  notes is recorded as unfinished and audited with the lines and files it will change before it
  writes any, so a crash partway leaves no write unaudited and the next press finishes it. Each run
  is audited per agent with the lines removed, the own lines counted, the files changed and the
  revisions rewritten, never the text, including a run that stopped on an error; such a run is
  recorded as unfinished and the next press finishes it. A finished clean-up never runs again for
  the agent; run again, it would find nothing to change. An agent no dream changed has nothing to
  clean.
- DRM-23: The control room keeps a friction ledger with no model: per agent, UTC day and
  signature, the count, the calls and seconds it cost, the first and last time and at most
  `refs_kept` transcript record ids. It reads only records it already holds: the transcript's
  tool calls and their ends, policy denials, turn ends, the user's messages and its own notes,
  permission requests, and the audit events of held egress writes, blocked keys and continues
  after a usage limit. Every unarchived agent is covered, sandboxed or not; no session is needed.
  A row MUST NOT hold an argument value, a message, file content, error text, a secret, a phone
  number or an email address.
- DRM-24: A signature is a kind, a tool and structured fields. The kinds: a call of a tool other
  than a shell that failed validation, whose next call of that tool succeeded with other
  arguments within `fix_seconds` (`bad_args`, with the argument names that changed); the same
  failing call again with no edit between (`repeat_failure`); a host and port the sandbox
  refused, an egress write held, a key blocked (`refusal`); a permission request by outcome
  (approved, denied, timed out) with its wait, and after a timeout whether the agent asked again
  within `ask_again`, its turn ended within `timeout_end` or it carried on (`permission`); a
  classifier denial (`classifier`) and any other denial (`denied`); a turn that was interrupted,
  cut by a restart and resumed, or ended in error (`interrupted`, `restart`, `turn_error`); a
  wait for a usage limit with its time (`limit_wait`); the same call with the same arguments
  `loop_repeats` times in one turn with nothing but reads between (`loop`, CI polling and
  waits left out); `search_run` reads and searches before a turn's first edit (`search_run`);
  and an owner message that stopped a running turn, or the same one of at least `restate_words`
  words sent again within `restate` (`correction`). A call a permission request or a policy
  turned down, timed out on or dropped MUST count only as that request or denial, never as a
  failed call, on a runtime that reports it as an error too. So MUST a call Seti turns down with
  no request: one Away denied, found by its call in Away's record within that Away, counts as
  `denied` with the reason away, and a call of a server's sign-in stand-in tool counts as a
  `refusal` of kind sign-in. An interrupt MUST count once: as a
  correction when the owner's message caused it, else as `interrupted`, and never as
  `turn_error`, on a runtime that ends an interrupted turn as an error too. The fields kept: an issue code with its argument path, in the call's own
  argument names, and its limit; a JSON-RPC code or a listed system error code; an HTTP status;
  an exit code; a command's program and, for a listed program with commands such as git or gh,
  the words that name the command; a refused host and port. Each field is kept only in its fixed
  form; the text read to find it is not kept.
  Why: a signature has to be the same on every day and in every agent to be counted, and it has
  to be safe to show any agent and the EA.
- DRM-25: Once a night, after the night is planned and on a tick the dream gates (plan use, host
  load, free disk) and the night's budget let through, the control room builds the ledger of every
  covered agent and drops days older than `friction_keep`, and audits one line with the agents,
  the signatures, the occurrences, the cases and the rows dropped; a night whose build failed is
  built again on a later tick. While Dreaming is off the ledger is built only when it is read. A
  build reads again from the day the agent's last build ran, or the last `friction_first` days the
  first time, never more than `friction_keep` days back, replaces those days and drops the agent's
  days older than `friction_keep` in one transaction, so building again leaves the same rows. A
  build rereads the current day in full, and runs only when the agent's transcript, requests,
  counted audit events or Away's denials changed since its last build. A read of one agent's
  ledger first brings that agent up to date, at most once per `friction_read`; a read of every agent's starts a build in the background
  when the last is older than `friction_refresh`, and says while one runs.
- DRM-26: A signature is a case when it came back on `case_days` days in one agent's window, or
  hit `fleet_agents` agents within `fleet_days`. Approvals of the same tool and command words,
  `rule_approvals` or more, are a rule candidate: the narrowest words first, and shorter words
  only for the approvals the narrower ones leave out; a shell command with no plain words makes
  none, a listed program with commands needs at least one command word, and a program that
  deletes, escalates or reaches out (`rm`, `sudo`, `ssh`, `curl` and the like) makes none. Every threshold is in `server/src/friction/thresholds.ts`.
- DRM-27: The Dreams view shows Friction: the fleet's signatures with the count of agents, never a
  record or an agent's name, and each agent's top `top_patterns` with counts, cost and a trend
  over the days, each opening its records in the agent's transcript. The EA's dreams tool reads
  the same for every agent or one. An agent at Seti control Self or Full reads only its own ledger,
  through `find_in_transcript` with `where` friction, by period or by words that match a tool,
  error code, refusal or label; a signature two or more other agents hit is marked fleet-wide,
  never with a count or a name, and naming another agent MUST be refused. Such an agent is told in its context that the ledger exists and
  to read it before retrying a call that failed the same way and after a refusal.
- DRM-28: What the ledger cannot find mechanically is left out: a Retry turn is not a correction,
  since the continue after a usage limit sends the same message; an owner message that rewrites
  or corrects in other words, the user's edits to drafts, and commands the user runs for an agent
  have no signal in the records but their text.

## 16. Audit

- AUD-1: Every change by the user, a delegate or the control room MUST be audited. A failed audit
  write MUST NOT fail the action.
- AUD-2: Record: `id`, `at`, `actor` (`user`, `agent`, `system`, `mod:<id>`), `kind`
  (`<area>.<name>`; a mod's own `mod.<id>.<kind>`, declared), `subject_type`, `subject_id`,
  `summary`, `detail`. An EA action is `user` with `detail.via = ea`; sessions, identity proxies,
  devices and unauthenticated requests are marked in `via` likewise.
- AUD-5: `hash = SHA-256(JSON([id, at, actor, kind, subject_type, subject_id, summary, detail, prev_hash]))`.
  The first event links to 64 zeros. Appends are serialised under a lock on the head. Each text
  field is hashed as it is stored: a lone surrogate becomes U+FFFD before both, and every cut
  summary ends on a whole character.
- AUD-7: Verification walks from the anchor to the head and reports the first event whose link or
  hash fails, as `{ok, checked, head_id, head_hash, broken_at, problem}`. Pruning after
  `audit_keep` moves the anchor to the last pruned hash.
- AUD-8: The head MUST be written daily to a log the control room's user cannot rewrite.
- AUD-10: MUST NOT appear in a record: secret or connection values; attached file content; direct
  message text; free-text answers (length only); side-question text; mod command arguments and
  edited field values (names only); typed terminal input. Text is bounded and redacted.
- AUD-12: Also audited: outward calls; classifier refusals; guard refusals; refused sign-ins (rate
  limited); placeholder misuse; each restart cut, resume and hold.

### 16.1 Settings document

- CFG-1: The control room MUST offer its stored settings as one JSON document with a `version`, a
  `revision` and a JSON Schema derived from the schemas that validate its settings writes. Its
  sections follow the settings groups and pages the user sees; lists are keyed by a stable name.
  An agent's and a workspace's own settings are documents of their own.
- CFG-2: The document, its schema and any error about it MUST NOT contain a secret value; a secret
  reads `set` or `not set`.
- CFG-3: Agents, mods and devices MUST be refused the document and its schema. The EA reads plain
  configuration only; security settings are absent from its document and schema.
- CFG-4: The control room MUST serve every setting's default in the shape of the document, and
  MUST show which settings differ from their default; the document filtered to those differences
  is a merge patch that turns the defaults into the document.
- CFG-5: A write of the document MUST be a JSON merge patch that applies whole or not at all: it
  names each invalid path, is refused whole when it names a security setting or a secret, refuses
  a path whose value changed since the client read it, needs each change with a consequence
  confirmed, records the audit events the settings pages record and one revision that undoes it,
  and MUST be refused for the EA, agents, mods and devices.

### 16.2 Tool usage

- USE-1: The control room MUST count each tool call an agent starts, its own and its subagents',
  as the transcript row that reports it is stored, into a daily roll-up keyed by UTC day,
  workspace, agent (with the name it had at the time), runtime, model, kind and name. Kinds are
  `builtin`, `mcp` (named `server/tool`), `seti` (the control room's own tools), `skill` (the agent
  called it) and `command` (the user typed it). Counters: calls, errors (counted against the
  call's row when its end reports an error), permission asks the user answered and of those
  denied, and calls the control room refused without asking.
- USE-2: The roll-up MUST hold names and counts only, never a call's input, result, path, URL or
  message text. A name that is longer than 64 characters or holds anything but letters, digits,
  `_`, `.`, `:` and `-` is counted as `other`.
- USE-3: Rows stored before counting began MUST be counted once by a background backfill that
  reads transcripts, archived ones included, and permission decisions from the audit log up to a
  cut fixed when counting began; later rows are counted live. The backfill resumes after a
  restart and never counts an agent twice.
- USE-4: The roll-up is kept `usage_keep` days. A read names its workspace or `all` explicitly,
  a range of days, and optionally one agent, and reads only the roll-up.

### 16.3 Account limits

- LIM-1: `GET /api/account/limits` MUST list each account agents sign in with once, however many
  agents or sandboxes use it: every saved Claude login and the unsaved one Claude Code uses, the
  stored Claude token while it signs sandboxed agents in, each connection holding an OpenAI or
  Gemini key while Codex or Gemini CLI is on, and each custom endpoint. Each entry names its
  runtime, a label safe to show (a saved login's name, an email as its first two characters and
  its domain, a connection's or endpoint's name), the saved login it is, its plan windows with
  their use and reset, when they were read, and the agents not archived that use it; one with no
  windows says why in plain words. Nothing in it, in a log line or in an audit detail carries a token, key or cookie. The
  accounts nearest a limit come first.
- LIM-2: Windows come only from paths the runtime already uses: Claude Code's usage API for the
  login it uses, and agents' rate limit events, which belong to the stored token for sandboxed
  agents after it was set and to the host login otherwise. The last reading of each account is
  kept, so a login no longer in use shows it with its time. An API key, a Gemini key and a custom
  endpoint report no plan windows and read as such, never as an error.
- LIM-3: A read serves the kept readings and never asks a provider. The control room asks at
  most every five minutes on its own, and on `POST /api/account/limits/refresh`, which the user,
  the EA and agents' `account_status` with `refresh` may send; a refresh within 30 seconds of the
  last read, or before `retry_at` after a failed one, shows the last read. Failures back off from
  five minutes, doubling to an hour. A refresh changes no state and is not audited.
- LIM-4: On Settings, Runtimes, each saved Claude login, the unsaved login Claude Code uses and
  the stored Claude token show their windows as compact meters with the percent, the reset in the
  hint, a near-limit fill in the warning style, the read time and the agents using it; one with no
  windows reads as a muted "No usage read yet" with its reason in the hint, never as an error. The
  login in use adds one muted line with where its reading came from and the last agent rate limit
  event, and no other part of the card repeats its meters. The saved logins carry one Refresh. Codex and Gemini keys and custom endpoints report no windows and
  show none. Settings, Usage lists no accounts. The plan's item in Status adds the fullest window
  of any other account once it reaches 80%, and its hint and the usage row's (API-45) list every
  account in one line.

- LIM-5: Each saved ChatGPT login and the separate Codex host login show their plan windows
  alongside the other accounts in LIM-1. Seti MUST read them through the pinned app-server in
  a private home without switching logins. Settings, Runtimes uses the saved login controls and
  usage meters of LIM-4. The window duration and reset come from Codex. Missing windows stay empty.

### 16.4 Usage analytics

- ANL-1: Usage analytics MUST be off on a new install. Only the user turns it on or off, in
  Settings, Analytics; the EA, agents, mods and devices MUST be refused reading or changing it,
  and the settings document lists it as a security setting. Each change is audited, and so is a
  deletion of the recorded events, with their count.
- ANL-2: While it is on, the control room records only events named in its catalogue
  (`shared/src/analytics.ts`). Each property MUST be a member of a closed enum, a boolean, an
  integer within a stated range, or a route template of the control room's own router with a
  parameter in place of every id; a free string MUST NOT be a property type.
- ANL-3: Every event MUST be validated against the catalogue before it is kept; one that does not
  fit is dropped whole and counted, never kept in part.
- ANL-4: An event MUST NOT carry a URL, a path, an id of the control room's objects, a name, any
  text the user, an agent or a sender wrote, a secret, or the user's identity. Each event carries
  a random id of the install and a random id of the user, made once and never derived from the
  user's identity, the surface (`desktop`, `phone` or `none`) and the actor (`user`, `ea`,
  `agent`, `mod` or `system`).
- ANL-5: A client names its surface in the `X-Seti-Surface` header of each write; the control
  room reads nothing else of the client for an event it records itself.
- ANL-6: Recording MUST NOT fail, block or delay the action it describes, a turn or an agent:
  events are held in memory and written in batches, and a failed write drops them and counts them.
  Each actor records at most `analytics_rate` events a minute; the rest are dropped and counted, so
  an agent that asks in a loop cannot grow the record.
- ANL-7: Recorded events stay on the install. They are kept `analytics_keep` and then dropped,
  oldest first, the row limit enforced as each batch is written; the user sees the newest exactly as kept, the count kept and the count dropped,
  and may delete them all.
- ANL-8: `SETI_ANALYTICS=off` MUST keep analytics off and refuse turning it on.
- ANL-9: The catalogue counts each request that waits on the user when it is asked, by whoever
  asked it (an agent, the EA or a mod), and once when it is settled, where it is decided. It names
  the request by its kind alone (a permission request's, a question's or a change request's), with
  its outcome (`allowed`, `denied`, `answered`, `dismissed`, `timed_out`, `expired`, `cancelled`)
  and how long it waited. An `ask_question` that repeats only questions already open is counted as
  a repeat; an answer or dismissal of one says whether its agent was running, and whether it had
  ended its turn within a minute of asking. It also counts the EA's typed messages and the end of
  each EA call, with its end reason, whether it joined on its own, whether the page was in the
  background, and its length.
- ANL-10: The user's own client MAY report browser events, and only those (ANL-14 adds more):
  the app's opening (browser, installed app or Android app, and whether it came back after 30
  minutes away), each
  screen it moves to (by section and settings page, never a URL or an id), and failures by class
  (a view that could not render, a chunk that could not load, a 5xx answer, a lost connection),
  at most one of each class a minute. A report is `POST /api/analytics/events` with at most 50
  events and 32 KB, each with how long ago it happened, at most a day; the control room stamps it
  with its own clock less that, checks each against the catalogue as it checks its own, and
  refuses the EA, agents, mods and devices. It MUST drop and count an event with a server event's
  name, one dated before recording last turned on (so a tab that missed an off records nothing of
  that time), and a failure of a class it already kept that minute. Client reports count against
  `analytics_client_rate` a minute, a bucket apart from the user's other events, so a busy client
  never crowds those out. The client asks `GET /api/analytics/recording` first and sends nothing
  while recording is off.
- ANL-11: The control room counts its own work as events, by kind alone: each agent it starts (its
  runtime, whether it is sandboxed and whether another agent started it), each turn a runtime ends
  (its runtime, status, cause, steps, duration and cost in cents), and each write it answers by the
  route that answered, its method, its status class and its duration. A write to a catch-all route
  and the background writes the client repeats on its own (presence, read marks, lookups, usage
  reports) are never counted. Audited changes that are usage count by their audit kind alone,
  mapped to a fixed event and action (a message sent, an agent's lifecycle action, a terminal, a
  file, a PR link, a dream, storage, a mod, sign-in, a settings area, Seti's start, stop and
  upgrade); a record's summary and detail are never read.
- ANL-12: Each kept event carries whether it is local-only, and a local-only event MUST NOT leave
  the install by any sink: every sign-in event, every change to a security setting (the sandbox,
  access defaults, permission rules and timeout, connections, secrets, SSH, network hosts,
  sharing, sign-in and analytics itself), and every write to a route that route coverage holds
  for the user alone on security grounds. Settings, Analytics says so in one line.
- ANL-13: An audited change counts only after its audit record is committed, and counting it MUST
  NOT throw into, slow or reorder the audited write; a failure there is dropped and counted.
  Writes count in a lane of their own a minute, apart from the client's reports and the actor's
  other events.
- ANL-14: The user's own client MAY also report, through the same route and checks as ANL-10, a
  pick in the palette (its mode, the kind of place or group of command it went to, and the length
  of the query and the number of results by band), a pick among file search results (name or text
  search, query length band, result count band), each file opened (its kind and whether it opens
  as text), and each send from the reply box (message, runtime command, shell, Seti command or mod
  command, the message's length by band, the number of attachments, whether it interrupted, and
  whether the agent was running; it counts attempts, so a send the server later refuses still
  counts, and more than 50 attachments count as 50). A query, a file name, a path, a command or
  message text MUST NOT be reported.

## 17. Mods

- MOD-1: Tiers are `theme` (tokens only), `bundled` and `third-party`. A mod's manifest (id,
  version, API range, capabilities, contributions, `securitySensitive`, `required`) is read
  before any code runs; one that is invalid or unmet keeps the mod off with a reason.
- MOD-3: All a mod adds is named `<mod>.<name>`, each key taken once. Turning a mod off MUST
  dispose all it registered and MUST NOT drop its settings or data.
- MOD-6: A mod is its own source (ACT-1). No mod runs programs, reads beyond a grant, sees a
  secret, holds a reserved power, writes as the user, manages mods or runs another mod's command.
  Each operation is checked against grant, scope and a strict schema; an agent outside a filter
  does not exist to it. Third-party text reaches agents only labelled as the mod's.
- MOD-8: Capabilities, each scoped: `tasks.read`, `tasks.manage`, `chat.post`, `files.read`,
  `net.fetch` (named public hosts), `connection` (a value the control room adds and redacts),
  `storage`, `notify`, `agents.context`, `messaging.adapter` (MOD-34); bundled only `mcp.read` (MOD-40), `oauth.read` (MOD-45), `seti.version`, `workspaces.layout`,
  `tasks.ask`, `tasks.dream` (reads the dream log and whether Dreaming is on or has run; its UI
  half starts Dream now and the log's Undo as the user who clicked, under DRM-16 and DRM-18). A mod's start or stop only records an ask for the user; an agent so started is
  sandboxed at `self` with the default credential and its first message marked as the mod's.
- MOD-12: Third-party logic runs outside the control room's process, in a fresh engine per event
  with no network, files, environment or children (`mod_limits`), and repeated failures turn it
  off. Its package is pinned by a SHA-256 checked before each start; its views run in an
  opaque-origin frame with hash-pinned scripts and no network.
- MOD-15: Install, grant, consent to every update of a third-party mod (shown as a difference of
  capabilities and files), enabling a third-party or security-sensitive mod, and safe mode are the
  user's alone; consent copy comes from the manifest. No new version runs until the user consents,
  behind the same passkey step-up as install; until then the running version stays, and an update
  can be skipped or rolled back to a kept version, which is one that ran. While Require passkey is
  on, every step-up action needs a passkey session and the local token alone is refused (API-33).
  The update's card lists each file it adds, removes or changes with its sizes, and the user alone
  MAY read a file's diff, computed from the two stored versions Seti pinned, and the new changelog
  as the author's words; both are third-party text, shown as text with hidden characters marked.
  Reading, applying and skipping each name the package hash the user was shown, and the server MUST
  refuse (409) when another version waits by then, so consent covers exactly the hash shown and its
  audit row records that hash. The EA MAY read that a version waits and which files change, never
  their contents; the EA, agents, mods and paired devices are refused applying, skipping or reading
  its diff or changelog, and refused applies and skips for an installed mod are audited, the rest
  counted per minute. The EA and agents at `full` MAY switch bundled and theme mods, never a
  `required` one off; safe mode holds every third-party mod off.
- MOD-23: Third-party mods MAY contribute settings, commands, slash commands, webhook senders,
  views, file viewers, status items, notification kinds, context text, themes, audit kinds,
  schedules, agent events (type, agent id and time only) and messaging adapters (MOD-34); all else
  is bundled only.
- MOD-25: A mod's command that takes an agent, and its view beside or over one agent, MAY name
  runtime capabilities it needs (RT-13). On an agent whose runtime's adapter does not declare one,
  the control room MUST NOT offer the command or show the view there, its slash command says it is
  not on that runtime, and the server refuses the command for that agent (409) to the user, the EA
  and agents alike.
- MOD-26: A mod's slash command MUST NOT take the name of one of an agent's settings, such as
  `restart`, `mcp` or `settings`, nor any name with `seti:`; a manifest that names one is invalid.
- MOD-27: A mod's command offered on the palette, an agent's header or menu, or a view SHOULD also
  be offered to the EA or carry `eaReason`, and a mod's route other than `GET` SHOULD name a
  command offered to the EA or carry `eaReason`; a route marked `userOnly` SHOULD carry `eaReason`
  (MOD-43). A route's `command` MUST name one of the mod's
  commands. The control room writes a warning to the mod's log for each one that does neither when
  it starts the mod; mod API 2.0.0 makes these MUST and refuses such a manifest.
- MOD-28: A bundled mod MAY place a view at the bottom of the navigation (`navBottom`). In the menu
  drawer of a narrow screen the view takes the height the sections leave and keeps a minimum, the
  sections scrolling first. In the icon rail of a wide screen it has the rail's width and MAY float
  a window over the page, above the page's own docks and panels and under the control room's
  dialogs, menus and toasts. A third-party mod MUST NOT place a view there.
- MOD-29: A bundled mod MAY put a command in the bar of a terminal (`terminalBar`), in an agent's
  Terminal tab (API-34) or as a layout's panel, whose header MUST then offer it too; the command's
  chord MUST work with focus in a terminal, and the shell MUST NOT get it. A chord pressed in a
  home-folder terminal (API-34) MUST run its command with no agent, even on an agent's page. The
  mod MAY paste text at the prompt of the terminal the user works in: the one the user last
  focused or used the bar of while it shows, else the only one showing. A paste MUST run only inside the user's own click or key press, MUST
  NOT press Enter or send control characters, and MUST refuse several lines unless the shell
  turned on bracketed paste. No route, agent, EA tool or background code of a mod pastes into a
  terminal.
- MOD-30: The Pad mod keeps up to 20 pads of up to 20,000 characters each, shown as tabs, and at
  least one pad always exists. Only the user's own devices add, rename, move, close or write a pad;
  closing one deletes it, and Undo brings it back with its name, text and place for a short while.
  The EA MAY read a pad and add a line to one by its name, the first pad when it names none; agents
  reach no pad. The mod also keeps a runbook of the user's commands (command, optional title and
  tags) in its own storage. An entry in which the share secret scan finds a credential is saved
  only at the user's word, flagged, masked in the list until picked, and never shown to the EA or
  agents. The EA MAY search the runbook and add an entry without a credential; agents reach none of
  it. The audit records each pad added, changed or deleted, each line the EA adds and each runbook
  entry added, changed or deleted by its id, never its text.
- MOD-31: A runbook blank is `<name>` or `{{name}}`, the name a letter then up to 39 letters,
  digits, `_`, `.` or `-`. `<name>` right after `<`, `{{name}}` right after `$` and a Go template
  word such as `{{end}}` are not blanks, nor is anything in single braces; a backslash right
  before a blank keeps it as typed and is dropped when the command pastes or copies. The form that
  edits an entry and the step that fills its blanks MUST mark each blank as the paste step reads
  it, and the form MUST list the names it will ask for. Ctrl+Shift+Y (Cmd+Shift+Y on Apple) opens
  the runbook with focus anywhere in the page, a text field or a terminal included.
- MOD-32: A bundled mod's file viewer MAY save the file it shows (`saves`). It writes only when
  the file on disk still has the hash the viewer drew on, as the user and audited as Files' saves
  are, and a file changed since is never overwritten without the user's choice. A bundled mod with
  `storage` MAY keep documents of up to 4 MB each and 64 MB in all in the control room's database;
  a write names the version it builds on, and one past a limit is refused with the size and the
  limit. The Draw mod (off by default) shows `.excalidraw` files as an Excalidraw canvas that saves
  itself and keeps unsaved work in the browser until a save lands; when the file changes on disk it
  shows the new version on a clean canvas and otherwise offers Reload or Keep. New drawing is
  offered wherever the palette opens, as a button on the mod's row and page and in a terminal's
  bar, and on Ctrl+Shift+D (Cmd+Shift+D on Apple) with focus anywhere, a text field, a terminal or
  the canvas included; it makes the file under `docs/` in the shown agent's working folder and asks
  which agent when none is shown. Keys typed in the canvas reach the control room's own chords and
  palette key first. Its canvas fetches nothing from outside the control room: fonts ship with the
  build, and collaboration, link sharing, the library browser, AI tools and web embeds are off. Send
  gives the drawing's agent a PNG of it as an image attachment with the file's path; while the mod
  is on, agents' instructions say that drawings are Excalidraw JSON in `.excalidraw` files. Drawings
  an earlier version kept in the mod's documents stay there until the user saves each one as a file
  in the agent's folder the user picks; the EA and agents cannot read them.
- MOD-33: The day's band is the control room's own: the sky's colour by the sun, the sun's path,
  the sun, the moon with its phase, the stars and sunrise and sunset from midnight to midnight, at
  the place the user set or the time zone's city, drawn with no mod and no lookup. A bundled mod
  MAY draw the weather into it through the `sky` point, at most one entry per mod and one sky mod
  drawing at a time; third-party mods MUST NOT. The band shows the mod's reading only once it is
  ready, so a reading that is off, loading or missing leaves the day drawn and says nothing. The
  `header` view place is retired. Beside the band the sky bar names the time and, once a
  reading is ready, the weather in words, and nothing about sunrise, sunset or an unset place; the band or the words open Today (a sheet on a phone) with
  sunrise, sunset, the day's length, the moon, where the day is placed, the sky mod's hours and
  facts, its settings as its own page saves them, and links to that page. The bar, the band,
  Today and the sky mod's hours give times in 12-hour form, such as 2:42 PM and 3 PM, whatever
  the browser's language.
- MOD-34: A mod MAY read the sends of a messaging service with the `messaging.adapter` capability,
  scoped to named https hosts under the same host rule as `net.fetch`, and a `messagingAdapters`
  entry per service: an id, a label, its tools as name patterns in `send`, `read`, `thread` and
  `manage`, the thread service its sends follow (`slack`, `whatsapp` or none) and its proof. A
  proof is `remote`, hosts that MUST lie in the capability's grant, or `marked`, a server only the
  user's mark (TOOL-18) names; a manifest with any other proof, or a remote host outside the grant,
  is invalid, so a mod never claims a server by its name or a program on the host. A `send`
  pattern with `*` MUST name at least 4 other characters, so `*` alone is refused. A third-party
  mod reads each call in its logic (`onMessaging`); a bundled mod registers the reading from its
  server half (`registerMessagingAdapter`). The consent line names the send patterns and says
  plainly that the mod's code receives the full arguments of every call to those tools, from every
  agent, before the user decides on it, that a pattern such as `get_*` hands it read calls too, and,
  when the mod also holds `net.fetch`, `connection` or `chat.post`, where it could send them on. Adding the capability, a host, or any change to an entry is an
  update that waits for consent (MOD-15). The service reads as `mod:<mod>.<id>`.
  Why: chat and mail servers Seti has no adapter for deserve a send card the user can check, and a
  mod can supply that reading without being trusted to decide anything.
- MOD-35: The control room MUST refuse a mod adapter whose remote host could name a host Seti's
  own adapters prove (PERM-20, PERM-25), the host of a server whose mark (TOOL-18) counts and
  chose anything but that adapter, or a host another running mod's adapter reads; the refusal and
  its reason go to the mod's log, which never names the user's server, and the rest of the mod
  runs. A server is identified by Seti's own proof first, then by the user's mark, and only then
  by a running mod adapter's remote host, so a mark the user sets later wins too. A mod adapter
  goes when its mod is turned off.
  Why: the services Seti words itself and the user's own choices must win over third-party code.
- MOD-36: A mod adapter only adds review, exactly as a mark does (TOOL-19): every tool its `send`
  patterns name and every tool it does not sort is a send, held by its rule (PERM-24), a starter
  set and Flow; a tool it sorts otherwise still reads as `sends` when its listing declares a send
  and gets the send card when PERM-31 would read it as a message; no call of its server is
  `quick`; Flow never takes its server as identified; a starter set allows only what the same
  server's set would allow without it; and rules decide its calls as any other's. Nothing a mod
  returns sets, matches or satisfies a rule or answers a request.
  Why: a mod's sorting is third-party code describing a server it may not control.
- MOD-37: A mod's reading of a send is for display only, and only a call of a tool its `send`
  patterns name reaches it: a tool it left unsorted shows as written, still held, and its read,
  thread and manage tools never reach it. The reading returns the recipient, copies, thread,
  subject and message, each as the value of an argument of the call; the control room finds each
  part's argument by that value and builds the card from the arguments themselves, under the
  checks of TOOL-20, and the card says the mod chose the parts for this call. When the reading
  throws, takes longer than 5 seconds, returns anything but text values, names a part that no
  argument holds, names one argument for two parts, or leaves out an argument that reads as a
  recipient, copy, message or HTML, the send shows in the generic form with `sends` and a
  `reading` that says why, never with the mod's own words, and it still waits. A request waits at
  most 750 ms for the reading: after that it shows the call as written and is worded again, once,
  when the reading comes. A request card in an agent's chat whose answers or message change while shown says Updated
  with an icon, announced politely to screen readers, keeps its buttons in their order, and ignores
  taps on its answer buttons for half a second after the change; no notification of a mod's send
  has a one-tap answer. The request's one-line summary is the checked recipient and message, else the
  call's own text. A reading of the same call is kept for a minute. A reading that throws counts as
  a failed event of the mod (`mod_limits`), so a mod that keeps failing backs off and is turned off.
  Why: a card is what the user approves, so it MUST show only what the call itself will send.
- MOD-38: The control room follows the thread of a mod adapter's send only for a tool the mod sorts
  as a send that ended well, only when its reading passes the card's own checks (MOD-37) and its
  recipient argument reads as a recipient by its name, by its thread service's own answer and that
  argument, by the rule TOOL-20 sets for a marked server's sends; never from a link in the answer's
  text, and never for an unsorted tool.
  Why: a reply reaches an agent only from a place that matches what the user approved.
- MOD-39: A bundled mod MAY place one card in the sidebar of a wide screen, directly above the EA
  row (`sidebarCard`). The control room shows at most two cards, of the mods first by id, draws
  each card's frame, and contains a card that fails so the sidebar keeps working. A card that
  renders nothing MUST take no room, and a card that appears or changes height MUST NOT move the
  agent list. In the collapsed rail a card shows its compact form, if the mod gives one, else
  nothing. A phone MUST NOT mount a card. A third-party mod MUST NOT place a card.
  Why: the sidebar is the control room's own surface, where a mod's card must neither push the
  user's agents around nor pass for the control room's own controls.
- MOD-40: A bundled mod MAY read through MCP servers the user signed in to with the `mcp.read`
  capability, which names servers by their connector id; a third-party manifest that asks for it
  MUST be refused, and one that asks for it MUST be marked `securitySensitive`; the EA and agents
  MUST NOT turn on or off, or change the settings of, a mod that asks for it, whatever its flag.
  The control room makes each call in its own process, over HTTPS to the URL its connector list
  names, whatever name the user's own server entry at that URL carries, with the host's own MCP
  sign-in saved for exactly that URL, never an agent's session or
  a credential bundle, and the token MUST NOT reach the mod, its UI half, an error, a log or the
  audit log. It MUST refuse a server the grant does not name, one the user has not signed in to, and a tool the server's own
  `tools/list` does not mark `readOnlyHint: true`, or marks `destructiveHint: true`; a tool with no
  annotations is refused. The mod gets only the tool's content and structured content.
  Why: a status card can show the user's own calendar without a token in mod code, and a read-only
  hint is the server's claim, so the user's choice of server is the defence that remains.
- MOD-41: A mod's MCP read MUST carry arguments of at most 16 KB and take an answer of at most
  256 KB, end within 10 seconds, and count against 10 reads a minute and 120 an hour per mod. It
  speaks stateless MCP first, one request per call with no session; when a server refuses the
  stateless tool list and takes `initialize`, it reads in a session of the older revisions, ends
  the session after the read and goes straight to one for that server for an hour. It offers no
  sampling, elicitation or roots, answers no question a server asks, follows no redirect and never
  streams to the mod. A refusal reaches the mod as a status, a reason from a fixed list (not
  added, signed out, not listed, not read-only, timeout and the like) and the control room's own
  words, with a server's message cleaned to one line without addresses, secrets or the token. Each
  read writes one line to the mod's log with the server, the tool, the outcome with its reason
  and the server's HTTP status, and the time, never the arguments, the answer or the server's
  words; the control room's own log gets one such line each time the outcome of a mod's reads of
  a server changes.
- MOD-42: Only a mod's own server code causes an MCP read. No route, op or tool passes a call
  through, and the control room MUST refuse a read made while the mod answers the EA, an agent or
  another mod: its route or command answering one of them, or its code run for an event they
  started or that came from outside, such as a webhook delivery, a host proxy lookup for an
  agent's egress, or the reading of an agent's send.
- MOD-43: A bundled mod's route MAY be marked `userOnly`. The control room MUST refuse the EA,
  agents' Seti tools and mods with 403 before the mod's handler runs, as for its own user-only
  routes; paired devices reach no mod route. Such a route MUST NOT name a `command`, and SHOULD
  carry `eaReason` (MOD-27).
- MOD-44: The Rich status mod shows the user's day from the sources the user turned on, to the
  user alone: its routes are `userOnly` (MOD-43), and nothing an event says (title, people, place)
  may reach a log line, an audit event, mod storage or any context the EA or agents read. It keeps
  events in memory only; I left stores the SHA-256 of the event's id and its end. Every outside
  text passes `plainLine` and shows as text, people show only as initials outside the You row,
  and a Join or Open link shows only for an https link on `meet.google.com`, `zoom.us` or its
  subdomains, `teams.microsoft.com`, `webex.com` or its subdomains, or `meet.jit.si`. Its Wispr
  Flow source reads only through `mcp.read` on `wispr-flow` (MOD-40), only while the user's own
  route asks, at most every three minutes. A source that
  cannot be read says why in the mod's settings, with the next step: the server is not added or
  not signed in to in Settings, MCP servers, offers no calendar tool, does not mark its calendar
  tools read-only, or did not answer in time. The mod and each source start off; with
  no source on, its card renders nothing. The card, the panel and Today judge what is on by the
  browser's own clock, however old the last poll: an event drops at its end, and next up shows as
  on from its start. When a source's read fails, the events it last read serve for 15 minutes from
  its last good read and then expire; meanwhile the source is stale and the card shows dimmed, with
  the time of that read in place of its timer. A read of upcoming events alone, such as Wispr
  Flow's `list_upcoming_meetings`, keeps a meeting read before it began through its scheduled end.
  The user's own answer counts where the source marks which attendee is the user; where it gives
  no answer of its own and the user does not organise the event, it counts where the user picked
  once, on the mod's sources page, which of the names on their meetings is them; never by a
  guessed name or address. That You row is the one place people show beyond initials: up to 12
  names, each through `plainLine` and cut to 80 characters, or an address cut to its name part and
  as little of its domain as still tells two people apart; the names load only when the user opens
  the row. The pick is stored as the SHA-256 of that attendee's address, else of their normalised
  name, or as none of them; the user changes or clears it from the same row. The Wispr Flow
  setting declares the pick's key in `forgets`, so Seti deletes it the moment Wispr Flow is saved
  off, whether the mod runs or not, and the mod also drops a pick it finds with Wispr Flow off.
  Audit events say that the pick changed or went, never whom it names. On an event where exactly
  one attendee has the picked hash, that attendee's answer counts; where several do, the answer
  is unknown and the event shows as On your calendar now. A pick by name can match someone else of
  the same name on another event. An accepted meeting or one the user organises counts as busy
  and comes first; a tentative one shows as Maybe in a meeting and ranks after an accepted one on
  at the same time; a declined meeting is never on now or next; an unanswered one shows as On your
  calendar now and never as busy; and without a mark or a pick every meeting counts as attended.
  With `SETI_RICH_STATUS_DEMO=1` a made-up day replaces Wispr Flow behind the same switch, never
  beside it, and its row says Demo data; the mod has no demo setting. Its Spotify source reads only
  through `oauth.read` (MOD-45) with the scope `user-read-currently-playing` and the one path
  `/v1/me/player/currently-playing`, only while the user's own route asks from a visible page:
  every 20 seconds while something plays, or once just after the track should end (1.5 seconds
  past its remaining time, never sooner than 5 seconds after the last read) when that comes first;
  every 30 seconds to two minutes while nothing plays or it is paused; no sooner than Spotify's
  Retry-After; and at most 5 reads in any minute and 220 in any hour. While something plays, the
  listening route also answers how long until the next read is due, and a visible page asks again
  just after it, so the card follows a track's end within about two seconds. Track titles, artists and cover addresses
  follow the same rule as event texts, held in memory as the last answer only and dropped as soon
  as the source is turned off or the user disconnects. The card shows Listening below a meeting on
  now or one starting within ten minutes and above anything else, with the cover, the time played
  of the whole as m:ss / m:ss and a bar, both moved on each second by the browser's clock between
  reads and held while paused; the bar glides only when the user allows motion. The cover comes
  through `oauth.image` (MOD-48) from `i.scdn.co/image/` alone, only when a view asks for it, and
  reaches the page from the mod's own user-only cover route as a data URL of a JPEG, PNG or WebP,
  so the page never loads from Spotify; without one the card draws a neutral tile. An episode
  shows its show, an ad or unknown item shows nothing, and a pause of two minutes takes it off.
  The demo switch replaces Spotify with two made-up tracks on a loop, each with a bundled cover,
  starting 25 seconds before the first one ends.
  Why: a calendar names people and plans, and a playlist tastes, the user never chose to share
  with agents.
- MOD-45: A bundled mod MAY read one HTTP API through an OAuth sign-in the control room holds,
  with the `oauth.read` capability. Each provider names https authorization and token endpoints on
  a host name, the exact scopes, one API host and exact GET paths with the query names each takes;
  consent shows all of them. Held tokens MUST carry a fingerprint of that declaration, and the
  control room MUST NOT use them once the mod declares the provider differently, for any tier,
  until the user connects again; the mod's settings then say so with the new consent words. A
  third-party manifest that asks for it MUST be refused, and one that asks for it MUST be marked
  `securitySensitive`. The sign-in is Authorization Code with PKCE (S256) on the user's own client
  ID, with no client secret; its state and verifier are bound to the browser session that started
  it, used once, and expire with the MCP sign-in's. The callback is the exact path
  `/api/mod-oauth/callback` on the address the sign-in started on, and it returns to the page the
  sign-in started from, or shows why it did not finish, as HST-13 states. Tokens and the client ID MUST be
  sealed in the secret store and MUST NOT reach the mod, its UI half, an error, a log or the audit
  log. Only the user sets the client ID, connects or disconnects: the control room MUST refuse the
  EA, agents, mods and paired devices, and the EA has no tool for it. Disconnect revokes the
  sign-in where the provider declares an RFC 7009 endpoint, and the control room removes what it
  holds for a provider no mod declares any more. The audit log records a client ID change, a
  sign-in started, finished, failed, set aside or removed, and a failed renewal, without a value.
  Why: a service with no MCP server can still feed a mod the user turned on, without a token in
  mod code or a secret in Seti.
- MOD-46: An `oauth.read` read MUST name a granted path exactly with only its listed query names,
  or be refused before any request. The control room sends the GET itself through the mods' fetch
  (https, public addresses, Seti's own names refused) to the declared API host alone, with no header
  the mod chooses, follows no redirect, takes an answer of at most 256 KB within one 10-second
  deadline for the whole read, renewals included, and
  counts it against 6 reads a minute and 240 an hour per mod and provider; a provider's 429 reaches
  the mod with its Retry-After. A 401 renews the access token once; a renewal refused with
  `invalid_grant` ends the sign-in. A read the mod makes while answering the EA, an agent or another
  mod is refused as in MOD-42; a mod's own timers carry no caller and may read, as for MCP reads.
  The token endpoint's answer is read unredacted on the server alone. A read writes a line to the
  mod's log and one line to the control room's own log with the path, the outcome and the time
  when its outcome changes, never the answer. A provider's refusal reaches the mod as its status
  and a fixed hint, never the provider's text, and Rich status words it on its source row with the
  next step; a read that finds nothing playing is a healthy one.
- MOD-47: A boolean mod setting MAY name up to 10 keys of the mod's own storage in `forgets`.
  When that setting is saved as false, by any path and whether the mod runs or not, the control
  room MUST delete those keys, whatever value they hold, after it has recorded the settings change.
  It records which keys went as `mod.data_forgotten`, or the keys it could not delete as
  `mod.data_forget_failed` and refuses the save with a 500, never their values, and names whoever
  saved the setting: the user, the EA or the agent. Who may save it follows the mod's own rule:
  the user alone for a third-party, security-sensitive or sign-in-reading mod, else also the EA and
  agents at Full.
- MOD-48: An `oauth.read` provider MAY name one image host and folder in `images`, and the mod MAY
  then fetch one image an answer pointed to with `oauth.image`. The host MUST be on the list of
  image hosts kept in the control room's code, today `i.scdn.co` alone: a manifest that names any
  other does not load, and a fetch to it is refused, so adding an image host is a code change to
  that list, never a manifest edit alone. A fetch MUST be refused with 409 unless the user holds a
  sign-in to that provider that still matches the grant, the one whose consent named the host. The
  control room MUST refuse, before any request, a URL that contains `?` or `#`, that is not https
  on that host with no port or credentials, whose path is not the folder followed by one name of
  letters, digits, `_` and `-`, or that is not written in its plain form. It sends the GET itself
  through the mods' fetch to that host alone, on public addresses, with no token, cookie or header
  the mod chooses, follows no redirect, takes at most 256 KB within 5 seconds, counts it against
  12 fetches a minute and 300 an hour per mod and provider, and hands the mod only a 200 whose
  `Content-Type` and first bytes agree on JPEG, PNG or WebP, as that type and base64 bytes. Consent names the image host; the
  grant's fingerprint leaves it out, since no token goes there. The mod's log names the fetch as an
  image and its outcome, never its URL, and a fetch a delegate set going is refused as in MOD-46.
  Why: a cover makes music recognisable at a glance, and fetching it on the server keeps the
  page's content security policy closed to the provider and its token away from the image host.
- MOD-49: The What's new mod's update check MUST tell the user when a newer Seti exists. A clone
  fetches its update branch and counts the commits the running version lacks. A release install
  asks the repository its `release.json` names, as `seti upgrade --check` does: the version
  `<repository>/releases/latest` redirects to, compared by semantic version, and only when that is
  newer, `CHANGELOG.md` at its tag, from which it takes the upgrade notes, features, fixes and
  speed-ups of every release after the running one, newest first. That check MUST send only https
  requests, refused before sending otherwise, follow at most three redirects, each to the
  repository's host or the raw-file host the control room's code lists for its forge and only at
  public addresses, send no credentials, end within 10 seconds, read at most 1 MB, and run at most
  every six hours in the background and on an explicit read (Settings, About, the EA or a mod),
  never sooner than 15 minutes after the last; a mod's `start` triggers one check per process.
  `SETI_UPDATE_CHECK=off` MUST stop every update check, clone or release, which then answers
  `unknown` with "Update checks are off". A failure is the `unknown` state with its reason, never an
  error. Note lines are text from the network: the control room keeps them as plain ASCII with no
  image left in them, nested ones included, and the page draws them without HTML; the EA reads
  them as quoted text, at most 3,000 characters, never as instructions. While
  a newer release waits, Settings, About shows its version, Update where MOD-50 allows it and
  otherwise `seti upgrade` with a copy button, its upgrade notes first, then its changes; a status
  item names the version, says when the
  release has upgrade notes, and opens About, and What's new keeps its dot on the way there. The
  user dismisses both for that version in About; the dismissal is kept on the server, so every
  device of the user sees it, and a newer release shows again. Neither the EA nor an agent may
  dismiss it. The EA reads the same update.
  Why: a release install otherwise learns of a new release only by running `seti upgrade --check`.
- MOD-50: Update in About MUST upgrade the control room to the newer release MOD-49 found, and
  only where the control room runs from a release in the user's own `seti.service` under systemd
  with `systemd-run` present and update checks on; anywhere else, a clone included, About shows
  `seti upgrade` as MOD-49 says and Update is absent, never an error. Only the user starts it:
  `POST /api/system/upgrade` MUST refuse the EA, agents' Seti tools, mods, paired devices, an
  identity proxy without a passkey session, and the local token outside a browser page it signed
  in, and MUST answer only the control room's own page (`Sec-Fetch-Site: same-origin`, a
  same-origin `Origin`, a JSON body). A passkey session MUST first confirm with a passkey check
  made within the last minute, whatever Require passkey says, so a check given for another action
  does not carry over; a page the local token signed in passes only while Require passkey is off
  (API-33). No sandbox, an agent's with home access included, MUST mount or show the release
  install's folder that holds `releases/` and `current`, whose scripts Update runs on the host. No EA tool and no Seti tool starts it, since it
  replaces the code every agent and the EA run under. The request names only the version the
  user read, and the control room MUST install only the release its own check found no more than
  15 minutes earlier, checking again first when its last check is older, and only when that
  release is newer than the running one and is the version named; any other version is refused,
  and the body takes no other field. One upgrade runs at a time. It MUST run as the running
  release's `scripts/upgrade-unit.sh <version>` in the transient user unit `seti-upgrade.service`,
  from an argument list with no shell, stopped after an hour, with only `PATH` and `SETI_HOME`
  added to the user manager's environment; that script runs `seti upgrade --version <version>`
  unchanged, so the archive's checksum and attestation checks, the database dump, the restart, the
  health check, the launch canary and the rollback rules are the command's own. The unit outlives
  the restart and leaves its output and exit status in `SETI_HOME/upgrade`, owner-only; the
  control room that runs afterwards reads them and MUST report the step reached (downloading,
  installing, backing up, restarting, checking) and the end: succeeded once the new release runs;
  failed, with the release that runs and the last 30 lines of output with secrets redacted; or
  lost, when the unit ended without an exit status. The run and `system.upgrade_ended` MUST say
  how the download was verified: against its build attestation, by checksum only, or by an earlier
  attempt that unpacked it, read only from a file the unit clears before each run and that only
  `install.sh`'s check writes, never from the output; anything else is reported as not recorded. The confirm step MUST show the release's
  upgrade notes first and how many agents are in the middle of a turn, whose turns the restart
  cuts and resumes as RES-1 to RES-4 say. A failed end stays on screen until dismissed. Starting
  and ending are audited: `system.upgrade_started` with who started it, from and to, and
  `system.upgrade_ended` with the outcome, the release that runs, the exit status and the step,
  never the output. A clone keeps `scripts/upgrade.sh` on the host: it builds an unverified commit
  with its development tools.
  Why: an upgrade that takes a shell on the host is the step people skip; the button adds no
  power to anyone but the user, since it installs only what the control room's own check found
  through the command's own verification.

## 18. Public surfaces

- PUB-1: The control room listens on loopback and refuses a `Host` that is not its own.
- PUB-2: Without a credential only these answer: liveness, the loopback local-token exchange,
  sign-in and first enrolment, device pairing, the app-association file, `POST /hooks/<id>`, share
  links (`GET`, `HEAD`) and the static client shell.
- PUB-3: Each public route MUST match an exact anchored path, read only the database, and be rate
  limited per client address (IPv6 by /64), with no shared cap others can drain.
- PUB-4: A share link serves a stored copy of one file behind a 32-byte random token, shown once
  and stored as SHA-256; the copy changes only as PUB-12 says. Sharing is off by default; unknown, revoked, expired and disabled links give
  the same 404, and `share_rate` applies.
- PUB-7: A share page is rendered once per published version, never on request, with no script
  or cookie, `no-store`, `noindex`, `no-referrer`, `nosniff` and `default-src 'none'`; downloads
  are never HTML or SVG. A file is shared only after path checks, a key and credential name deny
  list, `share_size` and a secret scan. The page wears Seti's palette and type, light or dark
  by the viewer's scheme, under one thin bar, with the faces the viewer has installed.
  This holds for every share but a rendered HTML share's page (PUB-10), whose code view at `/code`
  is this page.
- PUB-10: An HTML file's share always renders as a page; there is no setting to turn it off. A
  link stored with rendering off before this rule keeps showing the PUB-7 page until it is revoked.
  A file that is not HTML never renders, and the EA and agents cannot share. A rendered link answers a page with no script around a
  frame (`sandbox allow-scripts`) holding the stored copy, plus the code view at `/code`. The
  frame's document is served only to a frame (`Sec-Fetch-Dest: iframe`; else the same 404) and is
  sandboxed by its own policy too: an opaque origin with no cookies or storage (an in-memory stand-in
  only), no network but scripts, styles and fonts from the `SHARE_PAGE_CDNS` prefixes, images only
  from `data:` and `blob:`, no frames, workers, plugins, forms, popups, downloads or top
  navigation, and `frame-ancestors 'self'`; the page's `frame-src` names only that frame, so it
  cannot navigate elsewhere. Both carry PUB-7's headers, `Permissions-Policy` with every feature
  off and `X-DNS-Prefetch-Control: off`. Known limit: browsers let a script reach the internet
  through WebRTC, so a rendered page can send what it holds and what a visitor types to a host it
  names; rendering promises isolation from Seti, not the absence of network.
- PUB-11: The user MAY give share links and webhooks each a public address of its own, a bare
  https origin on a public hostname other than Seti's; the EA and agents cannot set one, and each
  change is audited with the origin alone. A request whose `Host` is such an address is served
  only if it is a `GET` or `HEAD` of a share path (share address) or a `POST` to exactly
  `/hooks/<id>` (webhook address); everything else gets a bare 404 with no client shell, sign-in,
  redirect or cookie, and no cookie is read. Links Seti makes and the webhook URLs it shows use
  the address when set; Seti's own host keeps serving both. A share page names its card, images
  and frame on the host it was asked for.
- PUB-12: A link MAY follow its file (Follow file, on for a new link, off for links made before
  this rule; only the user changes it, and each change is audited). Seti notices changes through
  a non-recursive watcher on each followed file's folder and a sweep of size, inode and times
  every five minutes, waits for two quiet seconds (at most thirty), and reads a file only when its
  stamp moved; public requests never read or trigger anything. A change is snapshotted with the
  same checks as PUB-7: a clean one replaces what the link serves, `task.share_refreshed`; one with
  scan findings, over a limit, gone, outside the agent's folders, leading to another file or of
  another type is held, `task.share_refresh_held` with the reason and finding lines only, and the
  link keeps its last clean version. A held change stores no content: its hash, reason and
  findings show in the share dialog, Settings, Sharing, Requests (`shares`) and as an Open-only
  notification. Publish this version is the user's act alone: it names the held hash, and Seti
  publishes only if the file still has that hash, else it checks the new version and refuses. A
  link publishes or holds at most 20 changes an hour; later ones wait. A refreshed Markdown file
  shows fences as code until the user presses Update, since only the browser draws diagrams. The
  card's address carries the version so chat apps fetch the new one.

## 19. Client contract

- API-1: Success is `{data, meta}`; an error is `{error: {title, detail}}` with 400 invalid, 401
  no credential, 403 reserved or cross-origin, 404, 409 wrong state, 413, 415, 422 secret in an
  answer, 429 or 503 retry.
- API-2: Every request body, query and path parameter MUST be validated against a schema shared by
  server and client. Failure: 400, title `Invalid request`, detail `path: message` joined by `; `.
- API-4: JSON `GET` responses carry a strong `ETag`; `If-None-Match` (weak comparison) answers
  304; the API is `no-store`. State without a stream is polled conditionally, paused while hidden
  or offline and fired at once on return.
- API-6: Streams are server-sent events with a keepalive every `sse_keepalive`. The agent stream
  resumes from a cursor (`after` or `Last-Event-ID`); too large a gap sends a fresh backlog.
- API-23: A resumed agent stream ends what it replays with `resumed`, and the client applies the
  replay together with it, so a chat shows the rows it missed in one step. A chat that was at its
  newest row shows the new newest row with no scroll in between; one scrolled up keeps its place
  and counts the new rows.
- API-42: A list whose length the user does not choose MUST stay cheap at any length. The agent
  stream sends the agent's subagents whole when it opens and after that only the ones that changed
  (`subtask-changes`: the changed subagents and the ids of any that went). A list of more than 100
  rows mounts only the rows near its viewport; its counts stay exact, each row tells screen
  readers its place in the whole list, and Up, Down, Home and End move focus to any row. A list
  on a settings page that grows with use, such as storage's agents or the shared files, mounts
  50 rows and 50 more each time its end scrolls into view.
- API-44: `GET /api/search` searches the conversation of every live agent (the user's prompts, the
  updates handed to agents and the agents' replies) in one query over the transcript index.
  Messages that hold the query's words as a phrase come first, then those that hold every word in
  any order, newest first within each; the last word also matches as the start of a longer one. A
  page holds 30 hits and the cursor of the next. A search has 2 seconds across all its queries,
  enforced by transaction-local statement timeouts and the driver's cancellation, and running out
  is reported as `timed_out`, never as an error; a caller that goes away cancels its queries. At
  most two searches run at once, each on one pooled connection; up to two more wait, and a newer
  search takes the place of the oldest waiting one, which answers 429. A hit carries its agent's
  id, title, colour and workspace, the message's id and time, who spoke, and up to 200 characters
  around the first match with the place of each matched word, credentials redacted as the
  transcript view redacts them, on the message's text with its line breaks. With `related`, the
  request runs no exact search and answers only what the EA's search index finds related, archived
  agents' messages among them, under its own 2 second budget and the same cap. It embeds the query
  only when embeddings are set up and the query holds no credential, and otherwise, or when the
  embeddings call fails, it answers from its stemmed words. The route answers only Seti's own page:
  a request whose `Sec-Fetch-Site` is anything but `same-origin` is refused before any query runs,
  and one without the header must not ride a session cookie. A query holding a null character is
  refused as invalid. The search is the user's alone: the route refuses the EA, agents' Seti tools
  and mods before any query runs, and neither the EA nor agents have a tool for it. The palette
  switches to this search when its query starts with `?`, which an empty palette also offers as
  Search conversations. It asks for hits 200 ms after typing stops and for related ones in a
  separate request only after an 800 ms pause, shows only the answer to the current query, groups
  hits under each agent's planet and name with up to 8 related messages its hits do not hold in
  their own group below, says in one quiet line whether the related messages matched by words or
  by meaning and, from `related_off`, why not by meaning (EA-29), with Set up opening the Search
  card when an endpoint or pgvector is what is missing, and opens a hit's agent with find on that message, in the hit's workspace.
- API-7: Lenient reads: a client MUST fail only on a wrong outer shape. A bad field takes a
  default, a bad list item is dropped, an unknown enum value takes a safe default (`idle` for
  status), and each repair is reported.
  Why: an older client must survive a newer server.
- API-8: Writes need a JSON content type and, from browser sessions, the control room's own
  `Origin`: exactly the scheme, host and port the request reached it on (the public origin on the
  public hostname), so a page on another loopback port, which browsers treat as the same site, is
  refused. A terminal WebSocket needs that `Origin` from every caller. Bodies other than uploads
  are capped at `body_max`.
- API-9: Auth is one of: the local token (`Authorization: Bearer`, loopback only); a browser
  session a passkey started, or on loopback the local token (HttpOnly, SameSite cookie,
  `session_life`, user verification for a passkey); an identity proxy's signed assertion,
  verified; a paired device proof. The first passkey needs a browser already let
  in or a single-use setup code printed on the host. Sign-in, setup and pairing are rate limited.
- API-49: The sign-in page names the host command that prints a setup code as the install has it:
  `seti setup-code` where Seti runs from a release archive, `pnpm setup-code` in a clone. The
  server decides from its own tree and sends one of those two fixed strings with the sign-in state;
  the command reads the install's settings file and finds its Node from any folder.
- API-33: While passkey sign-in is required, turning it off MUST come from a passkey session with
  a passkey check from the last five minutes; the local token alone is refused and pointed at the
  setup code. Turning it on and enrolling a passkey with the local token stay open, so the host
  alone can always get back in, and each change is audited.
- API-36: Every browser session is a record on the server, whether a passkey or, on loopback, the
  local token started it. Settings, Sign-in lists each live one with its device (the browser and
  system families only, such as Safari on iPhone; no fuller user agent is kept), how it signed in,
  when it signed in and was last used, and marks This device. Revoke ends one session and Revoke
  others every live session but the one asking. Ending a session, by Revoke, sign-out, removing
  its passkey or a new local token, ends at once everything it holds: its next request answers
  401, the terminal sockets and event streams it opened close, and the push subscription its
  browser turned on is dropped. A session that reaches its idle or absolute limit ends the same
  way within a minute, by a sweep that is audited, even if its browser sends nothing more. Paired
  devices keep their own keys. While Require passkey is on, ending another browser's session,
  Revoke others, removing or renaming a passkey, making a device pairing code, and removing or
  re-pointing push that another browser turned on need a passkey session with a passkey check
  from the last five minutes, and so does adding a passkey from a passkey session; a browser's
  own push needs none, and a write that skipped the check lands only while the row is still
  unclaimed or that browser's. The local token alone may still enroll a passkey (API-33), so the
  host stays the way back in. A local-token session holds only on loopback.
  `GET /api/auth/sessions`, `DELETE /api/auth/sessions` and `DELETE /api/auth/sessions/:id` refuse
  the EA, agents' Seti tools and mods, and each revocation is audited. `PUT` and `DELETE
/api/notifications/devices/:device_id` and its `/scope` refuse them too, whatever Require
  passkey is, since push devices carry these notices and the alarms.
- API-37: A new passkey, a removed passkey, a newly paired device, another browser signed out, the
  first sign-in with a passkey or the local token on a kind of device it never signed in on, and
  the first request of an identity proxy's identity are each announced: one audit line, a push to
  every device with push whatever the notification settings, the devices of the browsers a
  sign-out ends included, and a notice every other signed-in
  browser shows until it is dismissed there. The notice names what changed, when and on which
  device, and its Sessions button opens the list (API-36); the browser session that caused it shows
  none. A browser shows only notices newer than its first read of them, from
  `GET /api/auth/notices`, which keeps 7 days and refuses the EA, agents and mods. Passkey and
  device names hold no control, direction or invisible characters, and a notice quotes a name so
  that nothing in it can end the quote. "Never signed in on" is a coarse signal: Seti keeps one
  browser-and-system label per passkey or for the local token, so a second device with the same
  label or a forged user agent signs in silently; the Sessions list is the control. Seti looks
  nothing up about an address or a device to describe it. Why: a copied passkey, a pairing code
  someone else used or an identity the proxy admits by mistake would otherwise go unseen.
- API-11: Pairing takes a single-use 128-bit code (`pair_ttl`): the device posts
  `{code, name, platform, public_key}` (P-256) and gets `{device_id, scopes}`. Its proof is
  `Authorization: SetiDevice <JWS>`, header `{alg: ES256, typ: seti-device+jwt, kid: <device_id>}`,
  claims `{htm, htu, iat, jti}`, `iat` within 60 s, `jti` single use. A refused proof answers 401
  and MUST NOT fall back to another credential. Scope `widget` reads one redacted summary: agents
  that need the user with reason lines, a few agents with status, counts and today's cost.
- API-22: Scope `call`, granted at pairing, lets the Android app hold an EA call (EA-22).
  `GET /api/devices/call?notifies=on|off` answers `{live}` from the EA and records the poll;
  `POST /api/devices/call/hangup` ends the EA's call; `POST /api/devices/call/release` says the app
  stopped holding it. Each is rate limited per device and refused to every caller but a paired
  device's proof, and the start, stop and hang-up of a hold are audited as `ea.call_hold` with the
  device. The page reads `GET /api/devices/call/hold`: `{held, device, notifies}`, held while the
  app polled within 30 s. A device paired before scope `call` existed pairs again to hold calls.
  Why: a self-hosted Seti is often reachable only on a private network, where neither Android's
  app links nor the browser's notification delegation can be verified.
- API-15: A client that cannot reach the server keeps its data and shows no error until it
  answers. After a deploy, a view that fails to load reloads once per build if the server answers
  and no form is unsaved, else offers Update (API-20). A failure toast stays until dismissed.
- API-17: Every flow, full configuration included, MUST work on a phone-sized client.
- API-24: The web client draws a sky bar across the top of every screen, 48 px tall so the day's
  band keeps its size. A layout or grid list choice an older Seti stored in a browser is ignored
  and forgotten on the next load. The sky runs the bar's whole width as its background, under
  the window's own controls in an installed app; over it, each on a soft translucent pill,
  sit the wordmark at the left and the time and the weather in words and
  the "N need you" item at the right; a live EA shows on its sidebar row. The day's path keeps to
  the room between the pills, and the weather drawn for an hour sits over that hour on the path,
  fading out past the path's ends; a click on the sky outside the pills opens Today. The bar holds nothing
  else. The other status items, which with the needs-you item stand in for the status bar wherever
  this document names it, sit in a Status section under the sidebar's tools: Update and
  mods' items on one line, which takes no room when empty, then the plan usage row (API-45).
  Health items keep no line there. While a health item warns or fails, the tools end with one
  Status button: a caution sign with the count of those items, in the warning colour, or in the
  failure colour once any of them fails, never the attention colour, named and tooltipped as
  "2 things to check". While Seti's server does not answer it shows the lost link's sign
  instead, muted, named Reconnecting or Offline, even when other items warn, since each of them
  then shows only what it last knew. With nothing to check and the link up the button is absent
  and leaves no gap; informational states, such as MCP servers turned off, resources or the
  sandbox mode, never show it. Away has no item there: the Away tool shows it (AWAY-10), and its
  row waits in Status. Each item on the line shows a word beside its icon and names itself in a
  tooltip and to screen readers. The Status button opens Status, a row per item the line has no
  room for, Away, the plan and each health item, each with its reason and linking to its page;
  the palette's Status command opens it at any time. The usage row and the plan's row in Status
  open the login switcher, and Alt+A opens the one on screen. Items never overlap or shrink:
  those the line has no room for fold into Status, mods' items first, then Update. The EA is not among them: the sidebar has one EA row,
  at its foot directly above the tools. The row is one chip in one shape in every state:
  the light, EA and its state in a word, which open the EA page and are marked while it is open;
  then the inbox count and the call buttons; under them one line, cut off with the whole of it in
  a tooltip. At rest the chip is quiet, on the muted surface with a still light and no level: it
  says Ready with no line, so it is one row, and the call button at its end; Not running or
  Not set up, as an off state of the same one row whose tooltip and description say where to fix
  it, and while the EA can neither call nor chat a press opens Settings, EA instead of the EA page;
  or, only for a call the user started, Call failed with the error, in the error colour. While the EA is live (a call is on or starting, or
  the browser waits for a click before the EA can listen) the chip takes the card surface: the
  state in words such as Listening or EA speaking with the voice level, mute and hang up where
  the call button stood, and on its line the call's latest words or the click-to-listen prompt.
  Colours change between states, gently and at once with reduced motion; a line, when there is
  one, adds its height above the chip's foot, so the tools under the chip never move. The chip opens no card on hover or focus; its tooltip says only that it opens
  the EA, or the fix while it is off, and the EA page holds the call's state, level, Mute, Sleep, Audio and Hang up and the
  EA's settings. The open button's name says the state, such as "EA, ready" or "EA, listening",
  and each change of the live state is announced once, politely, to screen readers. Collapsed to
  a rail, the EA's icon sits above the tools' column with the shape at its corner, breathing
  while the EA is live, and its name states the state as the chip's does; a press opens the EA
  page. More's EA row shows
  the state as a shape and a word or its inbox count, and opens what the chip's press opens; while the EA needs setup, the call shortcut and the palette's Start EA
  call open the EA page, whose setup card says what is missing; More then leaves the EA out of its settings groups, since the EA's page
  opens its settings. Collapsed to a rail, every item shares one centre line, scrolling agents
  included, and the foot is, under the EA, the Status button under the same rule, the mods'
  navigation views such as Pad, and one Tools button. Tools opens a menu beside the rail with
  the tools as a labelled grid, which arrow keys move through, then the Update and mods' items
  and the plan usage row; a tool acts as in the open sidebar and closes the menu, as Escape and
  a click outside do, and focus returns to the button. The button carries one dot while any of
  its tools has a count or news, and a mark in the attention colour while Away is on, which its
  name also says ("Tools, Away on"). Every item waits in Status. In an installed app that draws its own title bar the sky
  bar is that title bar: at least 48 px tall, clear of the window's own
  controls, draggable where it holds no control. Under it a sidebar holds the shown workspace as one row that switches it, New agent, search, Home and Requests, the agent list, and at
  its foot the EA's row above one row of tools: Away (AWAY-10), the views mods place in the navigation (such as Pad),
  Context, the sections mods add, the group chat and Settings, each with its count and a mark on
  the open page or the open group chat, which docks in the agent's right panel slot. A section a
  mod keeps out of the sidebar, such as Dreams, is on More and in the palette only, and its mod's
  page in Settings, Mods opens it. Terminals live in an agent's Terminal tab (API-34); no page
  lists them, and no address shows a terminal alone. An old `#agents/terminal` address, or one
  naming a terminal, opens the agent whose folder this browser knows the terminal runs in, else
  Home, leaving no history entry. `GET /api/terminals` lists the running terminals for the
  Terminal tab and refuses the EA, as every terminal route does. On a phone More's Terminal tile
  opens the home terminal (API-34); a wide screen has no such tile, since the agent header's
  Terminal and Ctrl+` reach the terminals there.
  Ctrl+B or the sidebar's Sidebar button collapses it to a rail of icons, kept per browser; below
  1100 px wide it starts as a rail. The open sidebar's width follows a splitter on its edge, kept
  per browser. The button ends the sidebar's first row, right of the workspace switcher or of a
  takeover's Back row, and the rail keeps it as its first icon at the same height, so a second
  press needs no move up or down and keyboard focus stays on it. In the sidebar the agent list has no header of its own: its groups follow the section
  rows, and each group heading holds the list's actions (Archive on every row, the archived agents,
  Import) on right-click, long-press and a More button shown on hover or focus; the palette has
  each too. A row's Archive shows on hover or focus over the marks after its name, so the row's
  own hint also says when the agent is unseen. The agent layouts, such as the grid, toggle on
  Home's header and from the palette; the grid has no List toggle, since the sidebar holds the agents. The
  phone's Agents tab is titled by the workspace switcher, set as a heading (with a chevron when
  there is another workspace), with the list menu as its one control: Filter, any layout a phone
  can show, Archive on every row, the archived agents and Import. Opening
  Settings or Context puts that area's list in the sidebar in place of its content, under a Back row that returns to the page open before,
  with the EA's row kept at the foot; under the settings list a View
  group holds Shortcuts and a Dark mode switch, which the palette also offers. On a
  phone a strip with the band sits under the system bar, and a tab bar holds
  Agents, Home, a filled New agent button that opens the start page and is never a tab, Requests
  and More, which holds the tools as tiles with Away, Terminal, the mods' sections and the group chat among them, the EA,
  Shortcuts, a Dark mode switch and the mods' navigation views, and carries a dot while What's new
  has something unseen; an open agent or settings page takes the screen without the tab
  bar. The phone strip is the day's band alone, with no words: a tap opens Today, and its name
  carries the weather in words or the time for screen readers. The Agents tab counts the agents
  that need the user; a live EA call is one small mark at the strip's end that opens the call's
  controls; while a new build waits (API-20) an Update mark there reloads into it, so a page that
  hides the tab bar still offers it; the strip marks health only while something has failed, which
  opens Status as a sheet; Update, mods' items and the plan sit in one block under More, below the
  tools, and the tiles end with a To check tile under the Status button's rule, which opens the
  Status sheet.
  Text takes one of six sizes, each with its line height: meta (12 px) for secondary text and
  counts, UI (14 px) for every label, button, field, menu item, tab and navigation row, prose
  (16 px) for chat text and the user's own messages, subheading (18 px), heading (22 px) and
  display (32 px); prose and headings are serif, the interface sans, and nothing falls between
  the steps. The compact density of an agent frame sets its labels and controls a step smaller.
  On a wide screen with a mouse a control is 32 px tall: buttons, fields, selects, tabs, the
  sidebar's section rows, the workspace switcher and the settings pages' rows, which share one
  height, icon size, gap and padding. A small control inside a toolbar, such as an icon button
  or a chip, is 28 px, and a tiny one inside a line of text 24 px. The page bar, the agent's
  header and the side panel's header are 48 px and level with each other. Icons are 16 px, and
  14 px only inside a 24 px or meta-size control. On a touch screen every control still takes
  44 px and a phone page keeps its 56 px header. A menu's items read at the UI size, the size of
  the row or button that opens it, and at the meta size under the compact density. A chat's
  message box laps the end of its transcript, so text that scrolls down ends behind the box
  itself and never at a line above it.
  A Classic look, off by default and switched in Settings, General, Appearance, draws the same
  frame in the first Seti's manner: every face mono, at a prose size of 15 px; square corners on
  every control, card, field, message box and code block, with only dots, switches and avatars
  left round; flat surfaces with hairline edges in place of raised shadows and sunken wells; the
  transcript and message box across the whole pane; the user's own messages as full-width boxes
  tinted and edged with the primary colour; agent rows square, divided by hairlines and striped
  with the agent's colour; the state in the agent's header as an uppercase badge, filled with the
  primary colour while running and the attention colour while it asks; and Files, Diff and
  Terminal in the header with their words, which drop where the header runs short of room. The
  look owns type, corners, depth and message shapes and works with light and dark and with every
  theme, which keeps its colours; on the Default theme it also brings back the first cool grey
  blue palette with its blue accent, and the Default swatch shows that palette. Seti keeps the
  look with the theme for every device, and keeps it when the theme changes; the EA and agents
  with Full Seti control MAY turn it on or off wherever they may pick the theme. The frame itself
  does not change: the sidebar, sky bar, Status section and phone tab bar stay as above.
- API-45: The sidebar's usage row shows the plan of the login in use at a fixed height, so the
  agent list never moves when its numbers change: the 5-hour window as a labelled bar with its
  percent and reset time ("5-hour 62%, resets 4:10 PM") and, when reported, the weekly window as
  a thin bar under it with its percent at the row's end; with only the weekly window reported, it
  takes the bar. A fill is muted, takes the attention colour from 80 percent, and the failure
  colour only once a window is used up. Its tooltip names the login and every window with its
  reset, and the other accounts; a click opens the login switcher, or the account's settings
  without saved logins. Without usage it says the account's state, such as Logged out. The rail's
  Tools menu shows the same row; More keeps the plan's item in its status block.
- API-25: An agent's one mark is its planet: a circle in its colour (API-29) that is also its
  state, the same in the list, the rail, Needs you, the header, a grid tile, Requests, the command
  palette and on Home's map. The planet is filled while the agent runs, with a thin arc that orbits
  it (standing still for a reader who asked for less motion), and filled with a ring in the
  attention colour, apart from it by a gap, while it waits on the user or asks a question. It is
  hollow, a 1.5 px outline in the colour over a faint tint of it, while it rests: plain when idle,
  with a dot inside when done, a dashed outline while it waits for a usage limit, disk space or
  memory, half filled when its turn was cut off, a square inside when stopped, the same faded when
  archived, and a ring in the failure colour when its turn failed. An agent without a colour
  draws its planet in the muted text colour. Each keeps its state's name for screen readers and
  in its tooltip. Only the needs-you ring takes the attention colour, and only a failure takes
  the failure colour. A subagent's state, the needs-you counts and the notices keep the shapes:
  a diamond while it waits on the user, a speech shape for a question, a dot in a faint ring while
  it runs, outline, filled or marked squares for idle, done and failed. The
  agent list opens with the Needs you agents, each with its reason line, then Running and Idle,
  each group with its count, or the folders of ENT-32. The three are plain groups, the same in the sidebar and on a phone,
  with no box and no fold; their headings share one quiet style, and the diamond alone marks
  Needs you, which is absent when no agent needs the user. A row is at least 36 px tall, 44 px on a touch screen, with its
  name alone on the first line and its reason on a second. The sidebar uses two text sizes: one
  for the workspace, section rows and agent names, a smaller one for headings, reasons, counts,
  ages and the status. A
  running row shows its steps done beside its name and its live line beneath; a row waiting for a
  usage limit (TURN-22) shows when it continues as its reason line, one waiting for disk
  space (RES-35) its free space and the floor, and one waiting for memory (RES-43) its available
  memory and what a turn needs; no row shows a PR or its
  checks, which the open agent's header carries (API-26). A
  row starts with the agent's planet, never a bar or a second status mark, and keeps its other
  marks, such as the forgotten PR's clock, where they were; the open agent's row takes a wash of
  its colour with a hairline of it (API-29). Collapsed to a rail, the sidebar shows each agent as
  its planet in the list's
  order, named in a tooltip, and Up, Down, Home and End move between agents in either form. The
  diamond also marks the needs-you count in the status items, the Requests count, the phone's
  Requests tab and the open agent's state.
- API-26: An open agent's header is one row in two quiet clusters. On the left: where it works,
  only when that adds
  to the screen (its repo, or its workspace while another one is open); its planet at 20 px,
  whose orbit turns there too; its name; and one quiet
  phrase: the state in a word, or its pending requests in words ("1
  request"), which open in the right panel, or the state and the quiet question icon of a running
  agent whose only requests are its open questions (ATT-42); then the plan's progress (API-27); then, unless the
  agent asks the user, why it stands where it does, such as its status line or when a usage limit
  lets it go on, which gives way first in a narrow header. On the right, at even gaps: its most
  pressing linked PR as a small mark, its state by shape (open, merged, closed) and its number,
  in the failure colour only when CI failed, with "+N" for the rest, both opening every linked PR
  with Fix CI for the failing ones; Files, Diff and Terminal as icons with tooltips, each opening
  its tab of the right panel; Files and Diff stand aside while the panel shows its tabs, which
  stand in for them. Terminal always stays: pressed while the panel shows the Terminal tab, it
  opens that tab, switches to it from another tab, and closes the panel when pressed again; its
  tooltip names Ctrl+`, which does the same, and opening the tab starts no shell. No header tool
  folds into More at narrow widths, so Terminal stays in reach whenever an agent is open on a wide
  screen; More, which
  holds every other action of the agent and its mods; and the settings cog. While the right panel
  is open beside the chat, the header spans the chat alone and ends at the panel's edge, and the
  panel runs the agent view's whole height with its own header level with the agent's. The
  panel's header is one row that never wraps or grows: on the right, Files, Diff, Terminal and
  Processes as icons with tooltips, the shown one marked, arrow keys, Home and End moving between
  them, then Close; Diff's icon carries its changed files and the review notes still to send as
  small counts, and Processes its running processes, which its tooltip and name also say. On the
  left sits the shown view's own controls: the Terminal tab's terminals and actions (API-34), and
  for the other tabs the tab's name. On a phone the icons sit in the panel's page bar beside Back
  and the agent's name, and the Terminal tab's terminals take one row under it. The header never
  repeats what the agent asks, which its request card and the Needs you group carry. On a phone
  the planet and the name sit over one line: the state while the agent waits on the user, else that PR, else
  what it does or its state; Back carries the row's one needs-you count, and the agent's requests
  open from the diamond alone, or from the question icon alone for a running agent's open
  questions (ATT-42). A subagent's view uses the same row:
  the agent with its planet and any parent subagent as the crumb, each opening its view, then the subagent's name
  and state shape, and Stop while it runs; its facts and prompt sit under the row, its transcript
  and report in the reading column. On a phone its Back opens the parent and its line names it.
  An archived agent's view uses the same row with Restore and Delete. A grid tile, desktop only,
  uses the same row at compact density: the agent's planet, its name and state, its
  plan's progress as "N/M", that PR, and More, which also holds Files, Settings and the tile's own
  actions; a tile has no right panel, so it shows no Files, Diff or Terminal button and its More
  no Terminal row. The row drags the tile, and the tile's transcript, request cards and message box are
  the agent view's own at compact density, with a shallower room (API-29). A tile is a rounded card on the page with a hairline border,
  firmer while focused; a tile that needs the user takes the attention colour only on its planet's ring
  and its card.
- API-43: An agent's quiet line (its row's reason or live line (API-25), the header's reason and
  the phone's line under the name (API-26), the Needs you strip and card on Home, a request
  group's header and the share picker) is retyped when its text changes while the user sees it:
  the old text is erased from its end, one character at a time, back to where old and new first
  differ (all of it when they share no start), then the rest of the new text is typed, with a thin
  caret in the agent's colour (the text colour for a line with none) that goes when it ends. A
  character erases in 12 to 18 ms and types in 22 to 32 ms, varied slightly, and the whole change
  takes at most about 900 ms, a long line going faster. A line that appears is typed only, one
  that goes away is erased only. A newer text that arrives mid-change retypes from the characters
  on screen; changes never queue. The line keeps its height, width and cut-off with an ellipsis,
  and the motion runs inside its visible part. Screen readers hear the final text once, as a
  polite live region; the moving characters are hidden from them. Only a change of the shown text
  on screen moves it: first sight of an agent in a page load, the same text polled again, a row
  that reorders with the same text, scrolls into view or comes back after the user left the page,
  a row scrolled out of view and a line on a hidden page stay still and start no timers. At most
  four lines retype at once on a page; a change beyond that shows its new text at once, as it
  does for a reader who asked for less motion.
- API-34: An agent's Terminal tab (API-26), a full-screen sheet on a phone, lists the terminals
  opened in the agent's folder as sub-tabs, then, set apart from them, the home folder's
  terminals: this browser's, a layout's terminal panels and those another device opened, every one
  the server runs (`GET /api/terminals`). Picking another device's terminal shows it here. The tab
  starts no shell by itself; with none open it says so. One plus after the sub-tabs starts a shell:
  This agent starts it in the agent's folder, inside its sandbox when it has one; Home starts it
  in the user's home folder, on the host as the user and outside every sandbox. The shown sub-tab carries its own Close, which ends that
  shell. A home terminal's sub-tab carries a house, and the shown
  sub-tab's tooltip says where its shell runs and in which folder; no line of its own stands
  between the sub-tabs and the terminal. The house takes the warning colour, since a home shell
  reaches more than any agent; the agent's shell stays plain.
  A home terminal is the user's: it stays picked as the user moves to another agent's Terminal
  tab, and archiving, restarting or deleting an agent or changing its sandbox leaves it running.
  Nothing about a home terminal reaches an agent: not its prompt, its reach record, its Processes
  or its tools. In an agent's panel the bar is the left of the panel's one header (API-26), its
  sub-tabs scrolling sideways when they outgrow it; on a phone, and in Doctor's dialog, it is a
  row of its own. The bar stays one row and ends with the shown terminal's actions, each acting on
  that terminal, an agent's or a home one: the icons mods put there (MOD-29), such as the
  runbook; Find in its output (also Ctrl+Shift+F, Cmd+F on Apple) and Restart with a new shell as
  icons with tooltips; then one menu with Rename, Font, Setup (SBX-28) and, where a layout takes
  terminals, Open in that layout, which moves the shell there still running. On a phone Find and Restart fold into that
  menu. While a phone's keyboard is up the sheet's bar and terminal bar step aside for the
  shell's rows, the terminal bar staying while its rename field has the keyboard. On a touch screen every sub-tab and button takes a 44 px tap, and the terminal
  keys show under the shell. A browser forgets its terminals of agents archived or deleted, whose
  shells ended with them. With no agent open, Doctor's Terminal opens the home folder's
  terminals in a dialog with the same bar, starting a home shell. On a phone More's Terminal tile
  opens the same dialog on the home shell picked last, else this browser's newest home shell, and
  starts one only when there is none, so a second tap returns to the same shell with the output it
  sent meanwhile (API-39). On a phone the dialog fills the screen above the keyboard, its title
  steps aside while the keyboard is up, and closing it returns to the page open before More. Any
  shell no window shows ends 15 minutes after its last window closed, so none runs out of sight.
- API-35: On a wide screen the right panel (API-26) stays as the user left it when another agent
  opens: open on the same tab of Files, Diff, Terminal and Processes, at the same width, and
  showing the agent now open, as the chat does; closed, it stays closed. The Terminal tab shows
  the new agent's terminals with the one picked last there, or a picked home terminal (API-34);
  an agent with no terminal yet shows none until New, so moving between agents never starts a
  shell. Moving between agents leaves every shell running, so coming back shows the agent's
  terminals as they were. A mod's dock and the Requests drawer belong to their agent and do not
  carry over. An archived agent and a subagent have no panel, and the next agent with one opens
  it again. The open tab lasts until the page reloads, while the width stays in the browser. On a
  phone, where the panel is a full-screen sheet over the chat, another agent opens on its chat.
- API-39: A terminal in an agent's Terminal tab (API-34) keeps its view while it is out of sight:
  its screen, scrollback, cursor, selection and connection stay as they were. A home terminal
  therefore stays in place as another agent opens (API-35), with no reconnect, no repaint and
  focus where it was, and a keyboard move to another agent leaves focus in it rather than in the
  message box. An agent's own terminal shows again at once when its agent opens, with no blank
  frame, empty state or reconnect. A view out of sight holds the output its shell sends and draws
  it as the view shows again, so a busy terminal out of sight does not slow the page. A view out
  of sight lasts ten minutes and at most six are kept, the one hidden longest going first; closing
  a terminal, restarting it or moving it into a layout ends its kept view.
- API-40: A file open in Files shows one bar above its content: back, the file's name, then its
  actions. The list's bar (place, search, order, hidden files, refresh), its folder path and a
  new-file form belong to the list and do not show while a file is open; back returns to them.
  Actions never take a second row: once the bar is narrow, as on a phone, Copy contents, Download
  and Share move into one menu. The Files search shows only while it is open, from Ctrl+F (Cmd+F
  on Apple) or Search, and Esc or its close puts it away; with a file open it sits under the
  file's bar as the only second row, and picking a file from it opens the file with the search put
  away and its query kept for the next Ctrl+F. Find in a file's text opens under the bar the same
  way. A note on how a view shows its file, such as an HTML page's "Previewed offline: web links,
  remote scripts and images don't load.", is a quiet info mark among the actions, never a row:
  hover or focus shows it on a desktop, a tap on a phone, and it is the mark's accessible
  description. A view's own working controls, such as a diagram's zoom, a PDF's pages or a
  table's filter, MAY add a row of their own.
- API-47: A file in an agent's Files MAY be pinned, from its row (a Pin control that shows on
  hover or focus, and always on a touch screen), the row's menu, or the open file's bar (its menu
  once the bar is narrow); a folder is not pinned. Pinned files show in a Pinned group at the top
  of the Files list, above the folder path and the list or tree, in the order they were pinned,
  each with its name, its root and folder as a muted path, when it last changed and the same Pin
  control and menu as in the list; the group is absent while nothing is pinned. A pinned file that
  changed since the user last opened it from Files shows a small quiet dot until it is opened.
  The group stays current as its files change, through the same change stream as an open folder.
  An agent keeps at most 12 pinned files; at 12 the group says so, and pinning another is refused
  with that reason. Pins are kept on the server per agent, by the file's root and its path inside
  it, never an absolute path, and only for a file the Files view would show (HST-14), so they
  survive reloads and reach every device. A pinned file that disappears, or that Files no longer
  shows, stays in the group marked missing with Unpin, and is never dropped silently. While the
  agent is open, the command palette lists its pinned files, each opening in Files. Pinning and
  unpinning are audited. The EA pins and unpins any agent's files with `pin_agent` and its file,
  and lists them with `get_task` and files; an agent's own `pin_agent` and `get_task` do the same
  for its own files only, at Seti control Self or Full, and pinning for another agent is refused.
- API-38: A terminal's view connects once its cells are measured in the terminal font, so the
  shell gets the view's real size and output the server replays wraps as the shell wrote it. The
  terminal font falls back to Nerd Font symbols that Seti serves itself, so the icons programs
  such as nvim print draw; their file downloads only once a page shows such an icon, stays out of
  the offline cache, and the view measures its cells again whenever a face finishes loading, so
  text after an icon keeps its column. The terminal font is kept per device and applies to every
  open terminal at once: JetBrains Mono by default, or Fira Code, Cascadia Code, IBM Plex Mono or
  Source Code Pro, each downloaded only once chosen, or a family installed on the device, used
  only when the device has it and it is monospaced. A chosen font that fails to download gives
  way to the default with one notice, and the icon symbols follow every choice. A
  view that connects again where it left off gets only the output it missed. Any other view starts its terminal over and gets the last 128 KB of output the server keeps,
  and `ready` carries the sequences that set the modes the program had in force where that output
  begins: mouse tracking (9, 1000, 1002, 1003) and its encoding (1005, 1006, 1015, 1016), the
  alternate screen (47, 1047, 1049), cursor keys (1) and the keypad (66, `ESC =`), focus reports
  (1004), alternate scroll (1007), bracketed paste (2004), autowrap (7) and the cursor (25). The
  view writes them before the output, so a program that set a mode once at its start keeps it
  through a remount, a reload or a long sleep. The view sends mouse reports xterm.js makes outside
  UTF-8 as raw bytes (`bytes`), under the same size limit and input rate as typed text.
- API-27: An agent's plan shows in its header, right after the state: "N/M",
  where N counts the steps completed and not the one under way. The header, the plan and the
  agent's row in the list word the count the same way, and the count keeps its width while the
  name gives way in a narrow header; nothing in the row overlaps, and an agent without a plan
  shows none. On a phone "N/M" sits beside the state on the line under the name. The step under way shows in the item's
  tooltip and, while the turn runs, as a quiet last line of the transcript; nothing stands between
  the transcript and the message box. The whole plan opens only from the item, starting with the
  step it names, as a popover under it of bounded height with its own scroll (a bottom sheet on a
  phone) that Esc, a click outside or the item closes, and it starts closed on every visit
  whatever an older Seti remembered. A pending request has one frame, its card, in the chat
  column, the agent's right panel and the Requests page alike.
- API-28: A turn that edited files ends with one quiet line in place of its result line: "Edited
  N files", the lines added and removed, then the result line's facts (steps, time and cost),
  without the words "Turn done". A turn that did not run to its end keeps its outcome in words
  and in the result line's tone after the counts ("Turn failed: hit the step limit", "Turn
  interrupted"). The line keeps the result line's Copy reply and ends with its Diff button, an
  icon alone on a narrow line. It never wraps: a narrow line drops the cost, then the time, and
  then cuts the rest from its end, so the file and line counts and the outcome's lead ("Turn
  failed") stay whole while its reason may cut; the line's tooltip holds every fact. A turn that
  edited nothing ends with its result line alone.
  The figures come from the turn's own edit and write
  calls that finished, its subagents' included, summed per file over the calls since the previous
  turn ended; a command that changes files, such as a formatter, is not an edit call and is not
  counted, and a call whose counts are not on record leaves the totals out rather than guess. A
  turn whose start is not among the rows read keeps its plain result line.
  Opening the line lists the files with their status and counts. Its Diff
  button opens the agent's Diff tab (HST-15), and a listed file opens that tab on the file in the
  repository that holds it; on a phone the tab covers the screen as the panel does. The condensed
  transcript that `get_task` and `read_transcript` give the EA and agents follows the turn's end
  with the same summary and the files' paths.
- API-46: While a group of calls in the chat runs, its one line shows only what the running call
  does and for how long, with the running mark: no count of the group's calls and no marks. Once
  the group ends the same line, at the same height and place, shows the counts ("Ran 4 commands,
  read 2 files"), the latest call, the marks and the duration. A call that runs reads as a short
  plain phrase: "Reading src/db.ts", "Searching for TODO", "Calling github create issue".
  A shell call in the chat reads by the agent's own sentence for it, such as a Bash
  call's description, wherever its one line shows: its row, and the header of the group it folds
  into while the call runs or is the group's latest. The sentence is plain text in the line's
  normal font, cut to one line with an ellipsis while the row is closed; the line never also
  carries the command. A shell call with no sentence reads "Running" or "Ran" and its first
  command line, as other calls read by their tool and main argument. Opening the row shows the
  whole sentence, then the full command as code with its copy button, then the output. Request
  and permission cards are not tool lines: they show the command as Seti reads it (API-30).
- API-47: Text an agent, the EA, a mod or an outside service wrote renders its Markdown wherever
  the interface shows it, through the parser of ATT-41 and one of two components. A one-line or
  clamped surface draws bold, italics, strikethrough and inline code, shows a link as its text
  unless the line sits outside a button or link, and drops block marks so the text reads as a
  sentence; it is cut by what it shows. A body draws the block subset as notices do. A tooltip,
  an aria label or the Home graph's canvas gets the same text without its marks. Conversation
  search marks each matched word inside the rendered text, in code as in prose. The user's own
  words, names and prompts, commands, code, paths and branch names, what a permission or tool
  proposal card shows for approval, an MCP server's question, credential prompts, webhook and
  inbox bodies, and the audit log stay as written.
- API-51: A table in rendered Markdown (API-47) scrolls sideways in its own box and carries Copy
  table in a gutter at its top right, shown on hover or focus on desktop and always on a touch
  screen. One press puts the table on the clipboard twice over: as a plain HTML table with its
  header row, which documents, sheets and mail paste as a table, and as tab-separated cells with
  one line per row. Each cell is its rendered text: a link as its text, code without its marks, and
  tabs and line breaks as spaces. A browser that takes only text gets the tab-separated form. The
  button shows a check for a moment, and a failed copy raises a failure notice. Selecting cells
  with the pointer and copying gives the same tab-separated rows.
- API-31: Any line of a file in the Diff tab (HST-15), added, removed or unchanged, MAY take a
  note: on desktop from an add control that shows on hover or focus of the line, on a phone from
  a tap on the line, with the field under the line so it never covers it. A note covers one line
  or a run of lines in one hunk, holds plain text up to 1000 characters, and shows under its last
  line with Edit and Remove. The notes are a draft review kept per agent in the browser, never on
  the server: they survive switching files, closing the panel and a reload, and storage that
  fails loses only the draft. The Diff tab carries their count, and its foot shows it with an
  optional overall comment, Discard and Send. A note whose first line no longer reads as it did,
  or whose file left the list, keeps its file and quoted line and is marked as changed. Send
  composes one plain message, with no hidden metadata: a lead line naming the repository, the
  comment, then each file's path and under it each note's line or range, the line quoted, trimmed
  and cut to 120 characters, and the note. It goes as the user's own message through the message
  box's queue, so it waits while the agent works and starts a turn as any message does. Once the
  server takes it the sent notes leave the draft; when it fails the draft stays whole and a
  failure notice stays until dismissed. An empty draft cannot be sent. The EA and agents get no
  tool for notes, since sending a message already has one.
- API-29: An agent's colour is its identity, never a state, and shows in the
  same places in every view of it: its planet (API-25) wherever it is named; the open agent's row
  in the list, washed with the colour and edged with a hairline of it; and its chat, which takes
  the colour as a room. The room is a faint wash of the colour, 8% of it in the page colour, at
  the top of the transcript under the header that fades into the page within 9rem (4.5rem in a
  grid tile) and stays put while the transcript scrolls; a wash of the colour behind the user's
  own messages; the caret, a faint ring round the focused message box and the Send control; the
  highlight of selected text, 32% of the colour over what it covers, with the text unchanged; and
  small accents: the spinner of a running tool line, its plan's progress, the mark of a turn's
  end (the pen of its "Edited N files" line or the play mark of its result line), and the icon
  of a tool line under the pointer.
  Body text and links never take it. Marks take the colour fitted to the theme at 3:1 on every
  surface they sit on and apart from the attention and failure colours; text on a wash or under
  the room keeps AA, and the icon on Send keeps 3:1. While the agent needs the user the ring and
  Send turn neutral, so only the attention colour marks what to answer, and a disabled Send stays
  neutral. An agent without a colour, the EA and the start page use the neutral accent. Where an
  agent is named in running text, in the group chat, a small round dot of its colour comes before
  its name.
- API-30: Every request card, a tool permission or a change an agent asks for,
  answers with Allow in the attention colour, the one colour on the card besides its mark; a
  host request asks whether every agent reaches the host with an All agents switch, as a tool
  permission asks about its rule. A permission card shows its call once, in one block that scrolls
  inside itself: the command as written, the steps of PERM-22, a plan, or a tool call's one-line
  summary. One quiet toggle at the block's top right (a braces icon named JSON, `aria-pressed`,
  44 px on a phone, with a tooltip) switches that same block to the call's input as JSON, an MCP
  call's server and tool first, and back: the input as stored, secrets removed and cut at 8000
  characters with "..." where it is cut; the block opens on the readable form, and the toggle
  shows even when the input holds nothing the card does not, since the input is what the user
  approves. A call with only its input shows the JSON with no toggle. Control, direction,
  zero-width and tag characters in the command and the JSON show as visible markers such as
  `<U+202E>`, under a line "Hidden characters, shown as <U+...>". The card has no separate row
  or fold for the input: the block stands in place where Seti has no words for the call or
  lists its steps, and folds under Command (a shell call), Details (an MCP or network call) or
  Plan (open) where Seti's words state it. The Requests page, the phone sheet and a notification's
  Command or Details use the same block. Other raw text on a card folds under a line whose
  chevron turns as it opens. Home keeps the graph's filters in one Show menu beside
  Fit, and its agents list reads as the sidebar does: the planet, the name over what the
  agent shipped in 30 days. The Sources filter, on by default, draws what wakes the shown agents
  in the same graph: each channel agents subscribe to, each thread they follow and each desk that
  is on is a node with a line to every shown agent it wakes, and the line moves in the agent's
  colour while the source reached that agent in the last five minutes. A channel only the EA
  takes gets no node. A source's card names its kind, the agents it wakes, when it last fired
  and how often in the last 24 hours, and opening it goes to the channel on the Channels page or
  to the agent a thread or desk wakes. A followed Gmail thread's node reads by its subject and a
  WhatsApp group's by its name (THR-17), with the kind as the icon and the line under the card's
  heading, which shows two lines and the whole name in its tooltip; a direct chat stays
  `WhatsApp chat`, and a thread without a known title keeps its generic name. Two threads with
  one subject stay two nodes. `GET /api/home` carries these sources as names and counts only: no message text,
  sender, address or number, and a title only for the user's own read.
- API-50: A request or question card that goes, answered here, elsewhere or expired, leaves
  where it stood instead of vanishing: it turns inert at once, so no answer goes twice, and focus
  moves to the next card's first control or, with a keyboard, to the chat's message box. A card
  answered here first shows what the answer did (Allowed, Denied) for 450 ms; then it fades and
  folds its height away in 200 ms, so the cards and rows after it slide into place. A new card
  fades in. This holds in an agent's chat, the Requests page and drawer, a desk and the
  notifications. A chat at its newest line stays there through the fold, and rows that arrive
  glide down to it in 200 ms, or move at once past a screen and a half; a chat scrolled up keeps
  the row in view where it is. Under reduced motion a card goes at once and nothing glides. A
  failed answer leaves the card in place with its failure notice.
- API-52: Everything that folds open and closed, Show more on a message, a tool call, a subagent's
  call and report, a settings card and every other disclosure, glides between its folded and
  open height and fades in 200 ms on one calm ease, with no bounce, and its chevron turns in the
  same time. The row that was pressed stays where it is; closing a fold whose top sits above the
  view closes it at once and brings its top back into view. Under reduced motion every fold
  opens and closes at once.
- API-53: What appears, leaves or changes moves in the same calm language as a fold: 200 ms on
  the one calm ease for a move that shifts layout, 150 ms for a small fade, opacity and transform
  only besides the height or width a row closes, and no bounce or overshoot. A request row on the
  Requests page or in its drawer, a Missed row, a notification and an agent in Home's Needs you
  strip arrive by unfolding from nothing and leave by folding away (API-50), so the rows beside
  them glide instead of jumping; the strip folds away with its last agent. A phone's passing
  notice line fades in and out, and a newer one fades in over the one it replaces; a failure
  still stays until dismissed. Menus, popovers, tooltips, hover cards, selects and dialogs fade
  in and out in 150 ms, and sheets, the phone's agent actions, subagents, linked PRs and EA call
  sheets and a mod's dock slide in 200 ms, closing as they opened. A count that changes value,
  the status bar's "N need you", the Needs you diamond counts, a section's or panel tab's badge,
  the EA's unread count, the queued count, a subagent status count and an open-question count,
  rises into place and fades up once in 150 ms. Nothing moves on a screen's first draw, and a
  re-render that changes nothing, as polling and streaming do, never replays an arrival or a
  count. A button animates its colours, shadow and press only, never its size. Under reduced
  motion all of it is instant.
- API-18: A file for a message uploads as one request before the message goes out, at most
  `upload_file`; the client MUST refuse a larger file without sending it and name the limit. While
  a file uploads the client shows its bytes sent of the total, and the same for the draft's files
  together, and lets the user cancel it. After `upload_stall` without a byte the upload is
  `stalled`, with retry and removal. A failed upload shows its reason (too large, connection lost,
  or the server's refusal) with the file and in a failure toast. The server gives an upload up
  after `upload_idle` without a byte or `upload_time` in all, and keeps nothing of it.
- API-32: An image in a draft opens from its chip for marking up with numbered pins, boxes and
  freehand strokes in one theme colour, with undo and clear, by mouse or by touch; drawing never
  scrolls the page. Done flattens the marks into a PNG at the image's own resolution in the
  client, and that PNG takes the attachment's place through the API-18 upload, under the same
  name with a `.png` extension, which the draft's token follows. Marking up types nothing into the
  message, and Cancel leaves the attachment as it was.
- API-48: A file in a draft can be renamed from its chip before sending: Enter keeps the new name,
  Esc puts the old one back, and the extension stays unless the user edits it. A name that is
  empty, longer than `attachment_name`, or holds a path separator or a control character is
  refused, in the client and again by the server; a name the draft already has is set apart as a
  second upload's would be. The draft's token follows the name, the attachment carries it as
  `name`, and the file lands in the workspace under it, made safe as an upload's name is. A text
  file of at most `line_notes` lines opens from the same Mark up button as an image, with its
  numbered lines, to put short notes on a line or a run of lines, by mouse, touch or keyboard; the
  notes list with jump, edit and delete, the chip counts them, and they stay with the draft until
  it is sent or the chip is dropped. The file goes unchanged; below the message the agent reads
  one block per noted file, `Notes on <name>:` and a line `- lines 12-18: <note>` for each note,
  in line order, and a noted file is sent under that name.
- API-41: On a phone turned sideways the sky strip of API-24 steps aside, so the page keeps the
  short height; the tab bar and the page header stay. A phone's agent header holds Back with the
  needs-you count, the agent's planet and name, its requests, its settings and More; the panel of
  files, diff, terminal and processes opens from More, whose first row is Terminal, so the name
  has the rest of the width before it is cut short. Quick answers under a question show the whole answer on up to two
  lines. On a touch screen a group chat message keeps Copy reply on its author line. No sheet
  dismisses by a swipe, so none draws a drag handle; Close, Esc and a tap outside close it.
- API-19: A message in an agent's chat, a group chat or the assistant renders its sources as
  references. An http or https link inside a sentence keeps its text (a bare URL shows its service
  label, with the Slack channel's name when known) and gains a superscript `[n]` mark; `[^n]`
  footnotes and `[n]` with a `[n]: url` definition become the same marks. A bare URL never shows
  itself, whole or clipped, inside a sentence: a Slack file shows its file name and a page of no
  known service shows only its host, while the link and its Sources row keep the full URL.
  Numbers count from 1 per message in order of first appearance, and a repeated URL reuses its
  number. A link alone on its line, list item or table cell stays a chip, and code is untouched.
  A message with a
  reference ends with a Sources list (number, service icon, label, host), folded to one line on a
  phone. A quote with a reference inside it, a single reference in the paragraph after it, or one
  ending the paragraph before it, shows that source under it. A mark MUST NOT navigate within the
  client or create ids: on desktop hover or focus previews the source and a click opens it in a
  new tab; on a phone a tap opens a sheet with an Open button. Previews show only text derived
  from the URL and the message, bounded in length, and raw HTML in a message cannot produce a mark
  or a Sources list.
- API-20: Each UI build carries an id, which index.html names and `GET /api/system` reports as
  `build`. A client compares its own id with the server's on every poll, when it returns to the
  foreground and when it comes back online. When they differ it installs the new worker and reloads
  into the new build at a safe moment: at once while hidden or idle, never while the user types,
  a composer holds text, a dialog is open, a file uploads, a form is unsaved or an EA call is live;
  until then it shows one Update control in the status bar that reloads on demand. A hidden page
  waits only for uploads, unsaved forms, text no draft keeps and a live EA call. Composer drafts survive the reload. A failed
  worker install is tried again after 5 s, doubling to 5 minutes; after two failures the page
  reloads without it. A client reloads by itself at most once per build. A client already on the
  server's build lets a waiting worker take over at once.
  Why: an installed app resumes its old page and has no pull to refresh, so without this a phone
  runs an old build for hours.
- API-21: A UI build is made beside the served folder and swapped in whole, keeping the hashed
  files of the two builds before it. While the files swap, the server answers `sw.js` and
  `index.html` from the last complete build; it answers 503 only when no build was ever there. A
  missing file, such as an old hashed asset, answers 404, never the app shell. The worker loads
  pages from the network first and falls back to its cached shell only offline or on a 502, 503
  or 504; it serves hashed files from its cache first and never caches a response whose content
  type does not fit the file asked for.

### 19.1 Agent commands

- CMD-1: An agent's reply box MUST offer the control room's own commands for the agent's settings,
  each named `/seti:<setting>` (with `/seti:mcp` short for `/seti:access mcp`), the same on every
  runtime, each only where the runtime declares what it needs (RT-13); one the runtime lacks says
  so by name. A runtime's own command keeps its name: the control room MUST NOT hide one, except
  one named `seti:`, and typing a bare name such as `/acc` or `/mcp` MUST still offer the `seti:`
  command. The settings' rows, the palette's agent commands and the reply box's commands MUST come
  from one list of the agent's settings, so none of them offers a setting the others lack.
- CMD-2: A Seti command MUST run only on the user's submit in that agent's reply box of a line
  the user typed or picked there. A line that arrived another way (pasted, dropped, restored,
  handed over, taken back, or submitted by a script) MUST wait in a card with Run and run only on
  its tap, also after a choice picked from the completion list replaced it. Transcript rows,
  updates, group chat and Slack messages, webhooks, the EA, agents and mods MUST NOT run one.
- CMD-3: Each word of a Seti command MUST complete from a list: the setting's values, or the
  agent's own items with their state and where it comes from (Custom, Credential, Inherited), then
  each operation the item allows, each with one line. A choice that cannot be taken MUST show
  muted with its reason and MUST NOT be picked. Archive, restart, Bypass on, sandbox off, a raised
  Seti control and access that widens MUST ask the settings' own question inline with Confirm and
  Cancel first; a credential that changes access opens the dialog the settings open. Esc closes
  the card and leaves the draft. A command MUST be sent once however fast it is confirmed: the
  card's buttons are disabled until it settles, a failure closes the card and leaves the draft, and
  focus returns where it was before the card, the reply box with the caret at its end.
- CMD-4: A Seti command line starts `/seti:` and MUST be read by one grammar built from the list of
  the agent's settings: each setting's words, each item from the agent's own state, and each
  operation the setting allows. The control room MUST refuse a line the grammar does not define,
  a line on more than one line, with control or invisible characters, or longer than 300
  characters, and MUST NOT read a line that does not start with `/seti:` as a command. A line that
  widens what the agent reaches, or cannot be undone lightly, MUST run only once the user confirmed
  it (409 until then). Only the user runs one: the EA, agents and mods MUST be refused (403). It
  runs through the functions the agent's settings use, so it is refused, applied and audited as
  there, and the control room MUST refuse a `/seti:` line sent to an agent as a prompt (400).
- CMD-5: An agent's reply box MUST list the commands and skills of the plugins that agent loads,
  under the names its runtime reports: its folder is probed with the plugins of the agent working
  there, and a list probed with other plugins MUST be probed again on the next request, so turning
  a plugin on or off for an agent changes its list without a restart.
- CMD-6: An agent's reply box MUST list the skills and commands of the further folders that agent
  has (KIT-4): its folder is probed with them as further directories, and a list probed with other
  folders MUST be probed again on the next request, so adding or removing a folder changes its list
  without a restart.
- CMD-7: A list MUST record a fingerprint of everything it depends on besides the session: the
  plugins and further folders it was probed with, and the names and change times of the skills and
  commands of the user's own folder (KIT-2), the agent's folders and its plugins, and of the
  settings files that add commands or tool servers. A request whose fingerprint differs MUST get
  the old list at once, marked not fresh, and a new probe behind it, so a skill or command added
  anywhere an agent loads it is listed without waiting for the list to age.

## 20. Conformance

### 20.1 Core

An implementation is SETI-compatible when it meets all of:

1. Agent state and derived status: ENT-1 to ENT-4, ENT-13 to ENT-15, ENT-20 to ENT-22; RT-2, RT-6.
2. Turn lifecycle: TURN-1 to TURN-8, TURN-11 to TURN-14, TURN-18.
3. Update delivery: UPD-1 to UPD-8, UPD-11, UPD-13.
4. Attention: ATT-1 to ATT-11, ATT-14 to ATT-18, ATT-21, ATT-23, ATT-25.
5. Actors and reserved powers: ACT-1 to ACT-6.
6. Permission requests with timeout: PERM-1 to PERM-8, PERM-14; guards GRD-1, GRD-4.
7. Questions and levels: LVL-1 to LVL-5, LVL-8 to LVL-13.
8. Resilience: RES-1 to RES-9, RES-11, RES-12.
9. Audit chain: AUD-1 to AUD-12.
10. Client contract: API-1 to API-9.

### 20.2 Profiles

| Profile       | Adds                                                                                   |
| ------------- | -------------------------------------------------------------------------------------- |
| Sandbox       | all SBX, EGR, HST, CAP, SEC and CHG; PERM-10, PERM-13, PERM-15; GRD-2, GRD-7 to GRD-12 |
| Shared tools  | all TOOL (requires Sandbox)                                                            |
| Events        | all CHN; PUB-2 (hooks)                                                                 |
| Pull requests | all PR                                                                                 |
| Team          | all CHAT                                                                               |
| Assistant     | all EA; LVL-6                                                                          |
| Separate node | all NODE                                                                               |
| Mods          | all MOD                                                                                |
| Sharing       | PUB-4, PUB-7, PUB-10, PUB-12                                                           |
| Devices       | API-11, API-22                                                                         |
| Storage       | RES-16 to RES-41; RES-47 to RES-51; ENT-27 to ENT-30                                   |
| Analytics     | all ANL                                                                                |

An implementation without the Sandbox profile MUST NOT claim that agents are untrusted, and MUST
treat every agent as holding the user's access.

## 21. Security considerations

- The API runs commands as its user. Whoever drives it owns the host; hence ACT-1, PUB-1 and
  API-9.
- The sandbox is the boundary for agents. Permission rules and the classifier are not; they bind
  the runtime's tools, not what a shell command can do.
- The egress proxy cannot read tunnelled traffic, and it reads request bodies only as EGR-14
  says. A placeholder sent in another body, or to an allowlisted host the proxy does not
  terminate, is not detected; it is still only a placeholder.
- A webhook delivery that carries its secret as a bearer or shared token proves the sender but not
  the body, and puts the secret on the wire with every delivery.
- A custom sender definition decides how a public path authenticates, which is why only the user
  writes one (CHN-19).
- An unsandboxed agent can read every secret on the host. Seti's proxy for it (SBX-21) is a
  route its processes follow, not a boundary: it can unset the variables, open sockets directly
  and use the host's own logins, ssh and Docker.
- An agent on Host network (SBX-25) shares the host's network. It cannot bind a chosen TCP port,
  so it cannot pose as Seti, the EA, PostgreSQL or Redis on their ports (a listener gets a random
  ephemeral port, and SBX-25 keeps theirs out of that range), but it can bind UDP ports, bind and
  listen on abstract unix names, and it connects to whatever the host's network reaches: services
  on loopback by TCP (Seti's API needs a token it does not have, and the EA's TCP port answers
  only its token-less health, since Seti reaches the EA on its unix socket (EA-28); PostgreSQL
  over TCP takes it in without a password where `pg_hba.conf` trusts local TCP; Redis over TCP
  takes it in unless it requires a password), the local network and any host without the allowlist for
  traffic that skips its proxy, the cloud metadata address and the machine's cloud identity by
  raw HTTP (which is why SBX-26 asks), the host's abstract Unix sockets where the kernel is older
  than Landlock ABI 6, and other agents' TCP services on loopback. Its files, keys, SSH keys, the
  database's Unix socket and Seti's data stay hidden as in the sandbox.
- Where the sandbox cannot start on the host, no agent runs sandboxed and version control in an
  agent's folder runs on the host with only the settings of HST-2.
- Version control in the main checkout of an older agent's worktree runs in the jail of HST-2 too,
  so a worktree Seti restores runs none of the repository's hooks and only the filters its own config
  names, in the jail; files tracked through a filter the user's global config defines, such as
  Git LFS, are checked out as stored. The user's own git there reads only config an agent cannot
  write (SBX-16), unless the user's config points `include.path` or `core.hooksPath` into the git
  folder.
- Approval is review, not proof: a shared tool, knowledge note or mod the user allows unread runs
  with each agent's access. Cards therefore show the whole artefact and only the difference on
  update.
- Prompt injection reaches agents through updates, chat, knowledge and mod text. Wrappers and
  provenance lines lower the odds; an agent persuaded by such text acts within its own access.
  The repeat guard, automatic-turn pause and chat holds bound the damage in turns.
- Delegates share one guard set (ACT-3). A new reserved power MUST be added there, not per route.
- The audit chain detects rewriting and removal only against a head stored outside the user's
  reach (AUD-8).
- A scripted third-party view may still leak what its mod hands it through browser channels no
  policy closes; consent MUST say so.
- Push payloads carry reason lines and closing lines; they are redacted (SEC-8) but leave the
  host.

## 22. Work in progress (non-normative)

- Multi-node: a control plane with remote nodes that run agent sessions. Affects ENT-13, SBX, CAP
  and RES-1 to RES-4.
- Repository registry removal: the registry is gone (TURN-27); the repository, worktree and
  extra-folder fields on an older agent's record go next, and then its tables.
- Public paths for mods: declared, not available.
- Third-party mod install stays behind a developer switch until its runtime is reviewed.
- Native device clients beyond the `widget` and `call` scopes.
- Desks (3.8): the agent's requests on the desk as cards, and the desk beside the owner's chat.

## Appendix A. Reference constants

Values the reference implementation uses for the named constants. An implementation MAY choose
others.

| Area         | Constant: reference value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sessions     | `idle_close` 15 min. `interrupt_grace` 5 s. `tools_gather` 2 s.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Updates      | `wake_debounce` 5 s. `wake_max` 30 s. `batch_updates` 20. `update_body` 6000 characters. `auto_turns` 20 in `auto_window` 60 min. `slack_links` 3. `slack_link_deadline` 4 s. `slack_link_messages` 20. `slack_link_chars` 6000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Attention    | `stall_after` 20 min. `stall_check` 1 min. `push_cap` 5 in `push_window` 10 min. `focus_ttl` 45 s. `focus_report` 20 s. `call_ttl` 15 s. `away_after` 5 min. `ask_remind` 15 min. `seen_every` 10 min. `push_failing_after` 24 h.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Brief        | `brief_needs` 5. `brief_changes` 6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Desks        | `desk_waiting` 10. `desk_person_hour` 20. `desk_hour` 60. `desk_day` 200. `desk_wait` 24 h. `desk_client_minute` 30.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Changes      | `chg_pending` 5. `chg_hourly` 10. `chg_expiry` 24 h. `mcp_off_listed` 8.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Caps         | `mem_cap` 30% of host RAM in whole GB, 6 to 16 GB. `cpu_cap` 3 cores at half the control room's weight.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Shared tools | `tool_schema` 30 properties, depth 4, 8 KB; description 20 to 1500; timeout 1 to 600 s (default 120); 5 needs of 1 to 5 hosts. `tool_script` 64 KB. `tool_output` 256 KB.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Events       | Event `title` 200, `detail` 2000, `kind` 80. Subscription `events` 20 kinds. Log excerpt 1000. `route_retry` 30 s to 1 h, 12 attempts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Webhooks     | `hook_replay` 24 h. `hook_limits`: body 256 KB, 60 a minute per channel, 600 overall, 30 unknown ids a minute per client. Sender `max_age_s` 30 s to 1 day (default 300 s); detail 0 to 2000 characters (default 1000).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Filters      | `filter_limits`: code 10,000 characters; 32 MB; compute and wall 1 s; 2 workers, 2 s wait for one; output 16 KB; 20 log lines. `filter_warn` 3. `filter_samples` 20, each at most 256 KB.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Pollers      | `poller_limits`: interval 1 min to 1 day (default 5 min); timeout 5 to 120 s (default 30); compute 1 s unawaited, 10 s a run; 48 MB; 500 items; output 1 MB; state 16 KB; 3 runs at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Poller fetch | 20 requests a run, 5 redirects, 4 MB each, 12 MB a run. `poller_backoff` 6 h. `fail_streak` 5 (reminders 3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Reminders    | `reminder_limits`: interval 1 min to 7 days; 5 s; 256 MB; message 2000; state 16 KB. `cron_catchup` 1 h.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| PRs          | Create request 50 links. `pr_poll` 60 s. `ci_poll` 5 s, for at most 60 min a commit. `ci_settle` 10 s. `push_watch` 3 min. `pr_skew` 5 s. `subagent_wait` 30 min.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Threads      | `thread_cap` 50. `dm_window` 24 h. `chat_open` 30 min. `reply_settle` 10 s. `thread_rate` 10 an hour. `thread_quiet` 24 h. `thread_age` 7 days. `thread_quiet_week` 7 days. `thread_age_week` 30 days. `slack_name_stale` 30 days. `mail_read` 5 min, 20 threads a read. `mail_stale` 15 min. `thread_title` 30 days.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Chat         | Message 4000. Active agent: running, session open, or updated within 12 h. `chat_burst` 12 in 15 min. `chat_loop` 6 in 15 min.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Questions    | Answer batch 100 items. `notes_waiting` 10. Index 1500 characters. `note_stale` 3 failed checks in a row, or unverified 30 days (fact, environment) or 90 days (how-to, gotcha).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Assistant    | `ask_ttl` 10 min. `word_use` 60 s. `read_back` 600 characters. `settle` quiet 45 s, at most 3 min. `call_silence` 30 s. `call_requests` poll 2 s, batch time 3 s, floor gap 2 s (15 s after the EA's own question), spacing 60 s, snooze 10 min. `wake_phrase` 2 to 40 characters, at most 4 words. `keep_awake_seconds` 5 to 600. `relay_copy` 8 words. `relay_rate` 2 an hour an agent, 8 an hour in all, 400 characters.                                                                                                                                                                                                                                                                                                                                                               |
| Resilience   | `stop_grace` 7 s. `resume_pace` 3 starts 2 s apart, 20 s between groups. `grant_ttl` 15 min. `send_window` 24 h.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Memory floor | `memory_share` 10%. `memory_min` 2 GB. `memory_clear` 120%. `memory_check` 15 s. `memory_fresh` 5 s. `turn_memory` 1 GB. `turn_settle` 60 s.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Disk floor   | `floor_min` 10 GB. `floor_clear` 120%. `floor_critical` 50%. `floor_check` 30 s. `floor_fresh` 5 s. `reserve_size` 2 GB, or 1% of a smaller disk.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Limits       | `limit_pace` 3 continues 2 s apart, 30 s between groups. `limit_margin` 60 s. `limit_backoff` plan 15 min, burst 2 min, doubling to 60 and 16 min. `limit_continues` 3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Storage      | `orphan_grace` 1 h. `claim_window` 1 h. `size_walk` 400,000 entries or 20 s per folder. `size_walk_full` 100,000,000 entries or 1 h of work, in slices of 20,000 entries. `size_ttl` 10 min. `size_retry` 10 min. `floor_save` 1 min. `size_cache` 50,000. `orphan_checks` 4. `orphan_reuse` 5 min. `orphan_removals` 4. `disk_check` 10 min. `disk_fresh` 1 min. `storage_worker_heap` 256 MB. `storage_poll` 30 s. `docker_check` 10 min. `root_quota` 25 GiB. `quota_check` 1 h. `clean_window` 01:00 to 05:00 in Seti's zone. `clone_sweep_time` 1 h. `clone_idle` 14 days. `clone_quiet` 24 h. `clone_slim_wait` 3 nights. `clone_stale` 7 days. `tidy_rebuildable` 7 days. `tmp_idle` 2 days. `cache_idle` 7 days. `move_quiet` 24 h. `move_grace` 14 days. `root_moves` 3 a night. |
| Audit        | `audit_keep` 365 days. Summary 300. Detail string 500.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Tool usage   | `usage_keep` 365 days. Name 64.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Analytics    | `analytics_keep` 30 days or 200,000 events. `analytics_rate` 120 an actor a minute. `analytics_client_rate` 60 a minute. Buffer 2,000 events, written every 5 s. Newest shown 20.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Mods         | Storage 64 KB a value, 1 MB a mod. Ask 10 min, 3 open a mod. Command timeout 1 to 600 s. Schedule 5 min to 1 day.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Mod engine   | `mod_limits`: 32 MB; compute 5 s; wall 10 s (schedule 30 s); 50 calls; 10 fetches; queue 20; 60 events a minute; 20 failures an hour turn the mod off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Sharing      | Preview pages 1 to 50. `share_rate` a minute per client: 30 misses, 120 pages or downloads, 600 images. `share_size` 10 MB. Expiry 1, 7 or 30 days.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Client       | `sse_keepalive` 15 s. `body_max` 8 MB. `session_life` idle 7 days, absolute 30 days. Setup code 15 min. Sign-in notices 7 days. Attempts per 10 min: 20 sign-in, 20 setup, 10 pairing. `pair_ttl` 5 min.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Diff         | `diff_file` 3000 lines or 256 KB. `diff_files` 500.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Uploads      | `upload_file` 25 MB. `upload_stall` 30 s. `upload_idle` 60 s. `upload_time` 30 min. `attachment_name` 100 characters. `line_notes` 5,000.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Opinions     | `opinion_sizes`: question 8,000, context 60,000, files 40,000 in all, answer 8,000 characters. `opinion_files` 5. `opinion_rate` 1 at a time, 20 an hour, 60 a day an agent. Time 5 min. 4,000 output tokens. $1 a call.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Briefs       | `brief_chars` 12,000. Built from the first 20 and the newest 1,200 transcript rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Delegates    | `delegate_wait` 60 min. `delegates_running` 4 a caller. `delegates_install` 12. `delegate_budget` $10 a caller in 24 hours. Depth 1. Workers off by default (LVL-22). At `self`: `workers_live` 6, `workers_hour` 8.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Dreams       | Window 01:00 to 05:00. `dream_gap` 2 min. `dream_retry` 10 min. `dream_steps` 60. `dream_time` 20 min. `dream_budget` $1. Night budget $5. `dream_gates`: five-hour use 60%, weekly 85%, load 0.75 x cores, 5 GB free. `dream_digest` 40,000 characters. `dream_log` 30 days. Memory folder 512 KB, 100 files. `dream_quiet` 30 days. `dream_tidies` 5. `trash_keep` 14 days. `trash_keep_tight` 3 days.                                                                                                                                                                                                                                                                                                                                                                                  |
| Friction     | `refs_kept` 10. `friction_first` 7 days. `friction_keep` 35 days. `friction_refresh` 15 min. `friction_read` 1 min. `ask_again` 60 min. `timeout_end` 5 min. `loop_repeats` 3. `search_run` 30. `restate` 10 min. `restate_words` 4. `fix_seconds` 5 min. `case_days` 2. `fleet_agents` 3 within `fleet_days` 7. `rule_approvals` 3. `top_patterns` 8.                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Appendix B. Retired identifiers

Each was merged into a neighbouring requirement, except EA-13, EA-14, MOD-22, CHN-34, DRM-9 and
DRM-10, which were removed; DRM-19, DRM-20 and DRM-21 became RES-47, RES-48 and RES-49:
ENT-5, ENT-6, ENT-9, ENT-12, ENT-16, ENT-18, ENT-19, TURN-2, TURN-4, TURN-6, TURN-10, TURN-13,
TURN-16, UPD-6, UPD-7, UPD-10, UPD-12, ATT-2, ATT-6, ATT-12, ATT-15, ATT-17, ATT-19, ATT-20, ATT-22,
ATT-24, ATT-26, ATT-27, ATT-28, ACT-2, ACT-4, SBX-3, SBX-4, SBX-5, SBX-6, SBX-8, SBX-10, EGR-2,
EGR-3, EGR-6, EGR-8, EGR-9, EGR-11, PERM-3, PERM-6, PERM-9, PERM-11, GRD-3, GRD-5, GRD-6, GRD-9,
GRD-11, CHG-4, CHG-6, CHG-8, CHG-9, CHG-14, HST-3, HST-6, HST-7, CAP-3, CAP-4, SEC-3, SEC-4, SEC-6,
SEC-7, SEC-9, SEC-12, SEC-13, TOOL-3, TOOL-4, TOOL-6, TOOL-8, TOOL-9, TOOL-11, TOOL-12, CHN-2,
CHN-3, CHN-4, CHN-5, CHN-8, CHN-9, CHN-10, CHN-11, CHN-13, CHN-14, CHN-15, CHN-16, CHN-18, CHN-21,
CHN-22, CHN-23, CHN-24, CHN-26, CHN-27, CHN-28, CHN-30, CHN-34, PR-3, PR-5, PR-7, PR-11, CHAT-2,
CHAT-4, CHAT-5, CHAT-7, LVL-2, LVL-7, LVL-9, LVL-11, LVL-12, LVL-14, EA-2, EA-5, EA-6, EA-9, EA-11,
EA-13, EA-14, EA-15, RES-2, RES-5, RES-7, RES-13, DRM-9, DRM-10, DRM-19, DRM-20, DRM-21, AUD-3,
AUD-4, AUD-6, AUD-9, AUD-11, AUD-13, MOD-2, MOD-4, MOD-5, MOD-7, MOD-9, MOD-10, MOD-11, MOD-13,
MOD-14, MOD-16, MOD-17, MOD-18, MOD-19, MOD-20, MOD-21, MOD-22, MOD-24, PUB-5, PUB-6, PUB-8, PUB-9,
API-3, API-5, API-10, API-12, API-13, API-14, API-16.
