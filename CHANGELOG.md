# Changelog

Seti follows [semantic versioning](https://semver.org). Each release lists its features, fixes and
speed-ups, names the mod API version it carries, and starts with upgrade notes when a change asks
something of whoever upgrades. Before 1.0, a breaking change raises the minor version. Settings,
About shows the version you run and what each change brought.

## 0.7.0 - 2026-12-28

Mod API 1.58.0.

### Features

- evals: replay jobs agents got wrong on a sealed private Seti (#1067)
- integrations: add native Gmail and WhatsApp tools and extend Slack reads (#1049)
- ui: rows, toasts, overlays and counters appear and leave with the same calm motion (#1048)
- ui: everything that folds opens and closes with one calm motion (#1046)
- integrations: adopt Gmail, Slack and WhatsApp accounts in place (#1040)
- chat: copy a table from a message as a table (#1045)
- mail: deliver an allowed reply in its thread through the Gmail API (#1036)
- integrations: add Gmail downloads, Slack thread reads, WhatsApp pairing and signed package checks (#1038)

### Fixes

- gmail: reject follow-ups to disconnected sent replies (#1087)
- gmail: block replies without verified threading and a quoted original (#1086)
- mods: show a mod's late reading on its send card, and steady the slow browser tests (#1081)
- restart: tell an idle agent which background work a restart stopped (#1078)
- sandbox: a refused WebFetch says how to ask for the host (#1080)
- agents: reread a conversation before sending an older draft (#1079)
- sessions: end only the turn when the database goes away (#1076)
- team: a chat post returns at once instead of waiting for every agent it reaches (#1059)
- sandbox: comments, a failed cd and braces no longer hide a delete from the guard (#1069)
- start: the first message stays in view while an agent's session is slow to start (#1074)
- ea: announce every request, end a call hung up while connecting, and keep focus in desk fields (#1073)
- archive: keep build folders git does not ignore (#1071)
- sandbox: the command guard stops refusing output formats and text in heredocs (#1058)
- runtime: start an agent's process without a DNS lookup per open socket (#1063)
- server: keep running when a background promise fails (#1070)
- remove the causes of server tests that fail at random (#1068)
- chat: the last step through your messages always reaches the newest reply (#1064)
- upgrade: stop waiting for a release that keeps crashing (#1052)
- desks: a desk form without the dark slab, with smooth unfolding (#1044)
- credentials: keep the runtime accounts note inside its card (#1043)
- agents: keep a subagent's card to one line (#1042)
- chat: fold every embedded message in an agent's chat to two lines (#1041)

### Performance

- runtime: keep what a transcript folds into across a restart (#1065)
- turns: read only what is new when a turn starts (#1062)
- prs: tell an agent its CI result within seconds of the last check (#1053)
- hooks: run knip from its cache before a push (#1056)

## 0.6.0 - 2026-12-25

Mod API 1.58.0.

### Features

- questions: show a waiting question on an agent that is still working (#1035)
- ui: unify terminal, diff and files in the agent panel (#1033)
- questions: an agent keeps working while its question waits for you (#1034)
- mail: compose and send a properly threaded reply through the Gmail API (#1029)
- agents: show where an agent passed on your words (#1024)
- mail: check whether Seti can send threaded replies with the Gmail sign-in (#1025)
- security: scrub secrets from tool output Seti relays to agents, off by default (#1019)
- agents: an agent can show another agent the user's own words, vouched for by Seti (#1021)
- home: name a followed thread on the graph by its subject or group (#1022)
- threads: name a followed thread by its subject or chat name (#1020)
- home: the graph shows the channels and threads that wake each agent (#1009)
- requests: show what a reply answers on its request card (#1018)
- credentials: set a credential's GitHub App in Settings (#1017)
- chat: attach the Slack message a pasted link points to (#1016)
- credentials: sign agents in to GitHub as a GitHub App (#1014)
- agents: agents in the group chat can see each other's status and wait for a turn to end (#1008)
- harness: guard upgrades, recover pending resumes and rebalance sandbox resources (#995)
- harness: inspect agent access, refresh instructions and compare provider reliability (#997)
- credentials: assign saved Codex and Claude logins to profiles (#996)
- agents: open each enabled desk in the agent workspace (#991)

### Fixes

- questions: dismissing queued updates keeps your answers (#1037)
- requests: keep a request card to what you decide on, routine detail behind an info icon (#1031)
- requests: an answered card leaves smoothly and the chat keeps its place (#1030)
- agents: tell agents to cite the user's words and to ask for a receipt before asking again (#1028)
- questions: an agent needs you for a question only once it has nothing else to do (#1026)
- requests: show the whole message a reply answers, without repeating the card (#1023)
- permissions: answer a server's confirmation from the user's Allow rule (#1015)
- chat: show a queued message where the agent received it (#1013)
- threads: follow modern Gmail conversation links (#1006)
- ssh: allow fresh connections for SFTP gateways that stall on reuse (#1005)
- retention: preserve worktrees when Git status cannot be verified (#1000)
- harness: isolate access refresh failures and keep requests under user control (#993)
- codex: handle unavailable nested delegation and verify account MCP access (#999)
- codex: redirect denied calls and reconcile orphaned subagents (#994)
- harness: refresh inherited tools, connections and context for running agents (#990)
- sandbox: refresh SSH grants and trusted hosts during a running turn (#988)
- sandbox: issue TLS certificates for long DNS names (#989)

## 0.5.0 - 2026-12-20

Mod API 1.58.0.

### Upgrade notes

- Codex moved to 0.177.4 in 0.2.0. An install that names its own Codex program in Settings, Runtimes needs one that reports 0.177.4; press Seti's Codex there to use Seti's own copy instead.

### Features

- codex: show ChatGPT plan limits and keep tools available after restarts (#981)
- codex: support managed ChatGPT accounts and native subagents (#979)
- codex: while the rules decide, a call that no rule or check stops runs unasked (#977)
- codex: run Codex agents on the user's ChatGPT sign-in once they make one (#971)
- desk: requests on the desk (#968)
- analytics: count palette picks, file searches, files opened and sends, by kind and band (#967)
- analytics: count agents started, turns, writes and lifecycle changes, by kind alone (#966)
- desk: the Desks page, where people use a desk's form and answer its cards (#964)
- analytics: count which screens you open and what breaks in the app, on this install (#962)
- access: network hosts, defined once and switched on per agent or credential (#961)
- desk: people send through a desk's form, one turn each, and the agent answers with cards (#959)
- analytics: record approvals and EA use as named events on this install, off by default (#953)
- desk: show_card, the owner's Desk on switch, the desk brief, and desk proposals (#950)

### Fixes

- codex: route resumed OpenAI threads through the selected account (#987)
- ui: show the active Codex approval policy in agent sessions (#986)
- codex: wait for startup verification before reading account limits (#985)
- ui: omit Codex logos from agent navigation rows (#984)
- ui: show the Codex cloud mark in runtime controls and agent badges (#982)
- mcp: expose explicitly granted bearer servers to sandboxed agents (#980)
- codex: a thread Seti opens before any turn no longer marks the agent working (#976)
- codex: a turn resumed after a restart waits for Seti's Codex check instead of failing (#975)
- codex: a call that asks while the rules decide says no rule covers it (#974)
- codex: open the ChatGPT sign-in's hosts to Codex agents without an allowlist entry (#973)
- codex: a Codex agent on the user's ChatGPT sign-in starts without an OpenAI key (#972)
- analytics: the first turn-on of Record usage is never lost (#970)
- analytics: the Network hosts settings page has its own name in the catalogue (#965)
- runtimes: a runtime that cannot start says why, in the model menu and in Settings (#957)
- ssh: learn how many sessions a gateway takes per connection and log in again first (#958)
- ssh: password hosts log in on use, and again after the server ends the connection (#952)
- ssh: an agent's ssh-agent starts only once the one left on its socket has exited (#955)

## 0.4.0 - 2026-12-17

Mod API 1.58.0.

### Features

- about: a release install upgrades from About, with its notes, progress and rollback (#943)
- desk: store and edit an agent's desk, the form people will use it through (#940)
- ui: a Classic look brings back the mono type, square edges and boxed messages (#941)
- threads: two followed threads in one channel read apart in the agent's list (#942)
- about: a release install says when a newer Seti is out (#934)
- terminal: your aliases, tools and configs load in an agent's terminal (#931)
- ui: raised, flat and sunken surfaces give the sidebar depth (#932)

### Fixes

- install: the sign-in page names seti setup-code, scripts find Node 24, honest installer lines (#948)
- plugins: plugins from a local marketplace load in sandboxed agents (#947)
- mcp: sign-in and server errors show the host they came from, never a path or query (#949)
- ea: an EA that is not set up takes one quiet line in the sidebar (#946)
- agent: the Session tab names its nightly switch Dreaming (#945)
- composer: the Model button waits for the models instead of opening settings (#944)
- threads: an agent follows a thread once, however it names it when it sends there (#939)
- sign-in: a finished sign-in returns straight to Seti (#933)
- about: harden the release update check and let SETI_UPDATE_CHECK=off stop it (#937)

## 0.3.0 - 2026-12-17

Mod API 1.56.0.

### Features

- secrets: the user can rename the variable on a secret request (#927)
- ssh: a host can log in with a password (#923)
- rich-status: the listening card shows the cover and time, and follows the song (#926)
- agents: export an agent to a file and import it on another Seti (#922)

### Fixes

- chat: a group message that opens with a code block or table folds too (#930)
- agents: export long agents from their last compaction and move only what the chat shows (#925)
- settings: the login name field keeps a usable width (#924)

## 0.2.0 - 2026-12-17

Mod API 1.55.0.

Seti 0.2.0 brings a new interface: one calm, rounded layout on desktop and phone, with agents
listed by state, what needs you as one card in the conversation, and an agent's files, diff,
terminal and side chat in one drawer. Search now works by meaning as well as by words: with
pgvector and any OpenAI-compatible embeddings endpoint, Ctrl+K finds the conversation that answers
a question and shows the sentence that does. A new rich status card shows the meeting you are in
or the next one, and what you are listening to. Permissions are safer: every GitHub write an agent
makes is held, whatever command or API it uses, and a merge asks you once with the exact commit
you saw; rules show their hits and go stale when unused. Storage keeps the disk in hand: each
agent lives in one folder, a nightly clean removes finished clones and rebuildable folders, a full
disk pauses new work instead of crashing the database, and Docker's share of the disk shows with
a prune you confirm.

### Upgrade notes

- The rounded Calm interface is the only interface now; the older layout and the Terminals page are gone, and a terminal opens from the agent's header.
- Settings, Repos and warm caches are gone: a new agent starts in a folder of its own under `~/.seti/agents` and clones what it needs, and agents you have keep working where they are.
- Scripts and MCP clients that call the repository API must change: the `/api/repos` routes, the `repo_id` fields of MCP, capabilities, commands, knowledge and session import requests, and the `list_repos`, `get_repo`, `add_repo`, `update_repo`, `remove_repo`, `get_warm_caches` and `set_warm_caches` tools are removed.
- Browsers that signed in with the local token sign in once more; Settings, Sign-in now lists every session and can end one.
- A new version of a third-party mod waits in Settings, Mods until you allow it, instead of installing after a delay.
- Every GitHub write an agent makes is held, and a merge asks you once with the commit you saw.
- Agents on Claude models compact against a 400k-token window by default; a compaction rule you saved stays.
- Storage's nightly clean is on after the upgrade only if Dreaming and its Tidy step were both on; check it in Settings, Storage. When on, it runs between 01:00 and 05:00 for every agent and removes finished clones, stale `/tmp` entries, caches of agents idle a week and rebuildable folders unused a week, and it can move an agent made before 0.2.0 into a folder of its own; it never touches a main checkout, a folder in use or unsaved work.
- With the database on the same disk as Seti's data, Seti keeps a reserve file of up to 2 GB in `~/.seti/reserve`, pauses new turns under 10 GB free, and deletes the reserve under 5 GB to give PostgreSQL room.
- If you wrote your own systemd units, give `seti.service` and `seti-ea.service` the same `SETI_HOME`, or set `SETI_EA_SOCKET` in both; Seti reaches the EA only on its socket now.
- To go back to 0.1.0, run `seti rollback` and follow the commands it prints; they restore the dump the upgrade took into a new database, and everything recorded after the upgrade is lost. If the upgrade fails and its message suggests `pg_restore --clean`, do not run it: run `seti upgrade --version 0.1.0` and follow its commands instead.
- A rollback does not bring back folders the nightly clean or a Docker prune removed, nor browser sessions the upgrade ended; agents deafened in 0.2.0 hear the chat again on 0.1.0, and muted ones are deafened.

### Features

- codex: offer gpt-6.3-astra on Codex 0.177.4 (#913)
- permissions: an agent's merge asks once, at the GitHub write hold (#883)
- terminal: pick the terminal font, or an installed one Seti checks for (#894)
- dreams: a nightly friction ledger per agent (#882)
- rich-status: pick yourself once, and the card follows your own answer to a meeting (#890)
- composer: rename an attachment and add line notes to a text file before sending (#893)
- rich-status: a meeting shows the mark of the service its link opens (#887)
- files: pin a file so it stays at the top of an agent's Files (#884)
- search: rank topic questions by meaning, show the answering sentence, and index plans (#878)
- permissions: requests can time out after 10 minutes (#877)
- search: set any OpenAI-compatible embeddings endpoint, and re-embed safely on a change (#871)
- agents: a changed status line is erased and typed again (#869)
- search: say whether search matched by words or by meaning, and what turns meaning on (#868)
- rich-status: the card shows what you are listening to on Spotify (#856)
- mods: a mod can read one API through a sign-in Seti holds (#855)
- notices: notifications render Markdown (#853)
- terminal: a phone opens a home terminal from its tools (#850)
- home: leftover set-up items sit behind a caution button (#852)
- agents: agents can sit in folders in the list (#847)
- terminal: terminals live in the agent's drawer, opened from its header; the Terminals page is gone (#839)
- rich-status: a card above the EA shows the meeting you are in or the next one, from Wispr Flow (#842)
- search: the Ctrl+K palette searches every agent's conversation after ? (#834)
- mods: a mod can read through an MCP server you signed in to, and keep a route to you alone (#838)
- sidebar: one click turns Away on in the tools, and plan usage shows as a bar (#837)
- mods: a mod can place a card in the sidebar above the EA row (#835)
- agents: an agent's status line is written in when it changes (#826)
- agents: the model pill changes the model or the runtime from one menu (#823)
- auth: a new passkey or device is announced everywhere, and sessions can be revoked (#736)
- permissions: requests can time out after 3 minutes (#812)
- agents: the side drawer stays open on its tab when you switch agents (#805)
- team: an agent is deafened and muted separately (#797)
- requests: answers send by themselves five seconds after the last one is given (#792)
- ui: the open panel's tabs sit level with the agent header (#790)
- ui: selected text on an agent's page takes the agent's colour (#788)
- terminal: a home terminal opens from an agent's drawer (#780)
- ea: the EA row is one chip in every state, with no hover card (#779)
- mods: an update's card shows the files it changes, with a diff (#771)
- registered repos and warm caches are gone; agents clone what they need (#773)
- requests: a request worded again says Updated and ignores a tap on its way (#770)
- reach: an agent outside the sandbox lists what would change inside it (#768)
- mods: a mod can register a messaging adapter, and its sends are held (#767)
- mods: a new version of a third-party mod waits for your consent (#759)
- messaging: any MCP server can be treated as Slack, mail or WhatsApp, with its sends held (#762)
- db: seti db shape describes an install's database with no data in it (#763)
- sandbox: an agent's sandbox can share this machine's network with Host network (#751)
- sky: the bar's pills are glass over the weather, and times read in 12-hour form (#755)
- ui: an agent's colour is its planet in the list and the tint of its chat (#754)
- sidebar: the EA row above the icon grid becomes the live chip while the EA is active (#752)
- phone: the workspace is the agent list's title and New agent sits in the tab bar (#750)
- runtimes: each account row shows its usage, and Usage drops its Accounts section (#746)
- access: the prompt, the Access dialog and the EA read one reach record (#747)
- reach: the proxy counts what each agent reached, by host and day (#745)
- agents: seti roots moves agents with Docker and agents working in a subfolder (#744)
- home: a first-day card lists what the install still needs (#738)
- ea: the EA's provider and key are set in Settings (#737)
- resources: a turn waits with a reason when the host is out of memory (#741)
- reach: one record states what an agent can reach and why not (#739)
- ui: the calm layout is the interface (#727)
- agents: seti roots moves worktree, nested and unsandboxed agents into their roots (#701)
- health: a launch canary proves a sandboxed runtime starts after upgrades and moves (#734)
- backup: health shows the last good backup and warns when it shares the data's disk (#735)
- rules: each rule shows its hits and goes stale when unused (#733)
- composer: mark up an image with pins and boxes before sending (#732)
- agents: a resting agent with a forgotten pull request says so (#730)
- diff: notes on lines of a diff go to the agent as one message (#729)
- ui: the calm layout is the default in a browser that has not chosen (#726)
- storage: a full disk pauses new work and keeps a reserve for the database (#698)
- calm: grid tiles use the calm header, chat and message box (#681)
- calm: the sky runs the full width of the window, with the bar's contents laid over it (#692)
- start: a first prompt turns the start page into the agent's chat (#684)
- calm: an agent's colour runs through its view (#683)
- chat: a turn ends with what it changed (#678)
- agents: an agent stopped by a plan limit continues when it resets (#673)
- calm: subagent and archived agent views in the calm header row (#672)
- usage: the limits of every signed-in account (#669)
- calm: status items move to a small section under the sidebar's tools (#667)
- files: a Diff tab shows what an agent changed against a base branch (#665)
- mods: the Pad and runbook in the calm style (#663)
- terminals: a Terminals page in the calm layout (#658)
- start: the start page reads like the chat it opens (#661)
- ui: palette, toasts, dialogs and banners in the calm style (#659)
- context: context, knowledge and Dreams in the calm layout (#656)
- agent: the agent header in the calm layout (#654)
- ea: the EA chat and call in the calm layout (#655)
- requests: the Requests page in the calm layout (#652)
- agent: agent settings open from the cog as a popover (#651)
- settings: security and mod settings in the calm layout (#650)
- agent: files, terminal, processes and side chat share one right panel (#649)
- home: the Home page in the calm layout, with the graph, Needs you and Grid as today (#648)
- settings: app and agent settings in the calm layout, under More on the phone (#647)
- status: status items move into the sky bar, health folds into one dot (#646)
- sky: the weather in words beside the band, and a Today popover (#644)
- chat: what needs you is the one card in the conversation (#643)
- chat: tool calls, subagents and notices read as quiet lines (#641)
- chat: one reading column, with model and mode in the message box (#639)
- agents: the sidebar lists agents by state, with a Needs you tray (#638)
- rules: starter rules and example roles for a fresh install (#634)
- agents: idle agents move into a root once (#626)
- sandbox: caches follow the agent's home (#621)
- policy: edit the message of a sender command in place (#632)
- policy: read a send of an unrecognised MCP server as a message (#630)
- mcp: say what Seti recognises each server as (#629)
- ui: the Calm frame with the sky bar, a sidebar and a phone tab bar (#624)
- ui: a Calm layout switch with its own palette and type (#617)
- agents: a new agent keeps everything in one root (#616)
- storage: one row per agent root, a soft quota and tmp in the nightly sweep (#613)
- sandbox: agents clone from GitHub, GitLab, Bitbucket and Codeberg without old file versions (#608)
- dreams: a dream removes clones whose work is merged or closed and saved (#604)
- compact: agents on Claude models compact in a 400k-token window by default (#602)
- storage: what Docker takes on disk shows in Storage, with a prune you confirm (#590)
- mcp: a sign-in returns straight to Seti, with no link to paste (#587)
- sandbox: an agent outside the sandbox can use the credential proxy (#569)
- access: give an agent a rootless Docker engine of its own behind its sandbox (#582)
- ui: long settings pages fold the cards people mostly read (#580)

### Fixes

- mods: read a provider's refusal hint from a plain text body (#921)
- release: restore a rollback dump into a new database, so a later upgrade starts (#917)
- release: read an upgrade note wrapped over several lines as one note (#915)
- sandbox: an allowed command runs no snapshot, PATH or git config code the agent wrote (#906)
- permissions: a merge card pins only the commit the user saw, and holds auto-merge pushes (#905)
- permissions: an allowed gh command runs only gh, never the shell's startup code (#901)
- chat: a long group chat message folds in an agent's chat until opened (#904)
- storage: the Docker prune removes only the images its confirmation listed (#903)
- storage: the Docker prune names the images it removes and warns about local builds (#897)
- storage: the clone sweep reaches clones in ticket folders, and agents see their stale clones (#895)
- ea: say a GitHub number as pull request 582 in web, or issue, where the call says which (#899)
- ui: agent text renders Markdown wherever it is shown (#873)
- proxy: hold every GitHub write whatever its transport, path or GraphQL form (#885)
- mods: a setting that forgets audits the save first, deletes null keys and records failures (#896)
- ea: say Slack channels and mentions in words and never read a send's format aloud (#891)
- terminal: nerd font icons draw in the terminal instead of missing glyphs (#892)
- rich-status: the sources page is laid out like the MCP servers page (#889)
- ea: the wake phrase is heard however speech to text spells Seti (#888)
- dreams: lists of plain numbers stay in notes, and a clean-up is audited before it writes (#886)
- dreams: a dream never writes contacts, secrets or credential paths into memory (#872)
- rich-status: the Spotify row says why a read fails and what to do, and shows much less (#880)
- ui: the open panel's selected tab reads as one calm tab (#881)
- chat: the message box has one rounded edge, with no rounding inside it (#879)
- settings: the memory and CPU caps sit after the graphs on Resources (#874)
- ui: the page that returns you to Seti after a sign-in uses the rounded style (#870)
- sidebar: the rail folds its tools into one button, and its items share one centre line (#867)
- search: conversation search snippets render Markdown with matches marked (#866)
- agent: the access settings drop the bare count of outward calls (#865)
- sidebar: things to check are one caution button in the tools, not a row (#863)
- rich-status: the meeting card is shorter, with its people stacked on the tile (#862)
- mcp: a loopback sign-in address is http only, and its tests pin the forged-origin cases (#861)
- mcp: the redirect URI shown for a sign-in is the one Seti sends (#860)
- notices: the notice text uses the one shared line collapse (#859)
- rich-status: the Wispr Flow source says why it cannot be read, and finds the server you added (#857)
- chat: a running group shows only what its call does now, and its counts once done (#854)
- chat: the working line says what a command is for, and the command shows when you expand (#851)
- rich-status: a meeting on now shows the video icon once (#849)
- mcp: the setup note for Google asks for a web application client and its redirect URI (#845)
- rich-status: the card lets go of a meeting when it ends or its source goes quiet (#843)
- ui: the SETI wordmark's capitals leave from and fold back onto the logo's letters (#841)
- requests: a reply's card names its thread by subject (#833)
- chat: a turn that edited files ends in one line, edits and facts together (#840)
- chat: the ring on the message you step to follows its rounded bubble (#836)
- ui: the SETI wordmark opens smoothly while the page is busy, and hidden terminals stop redrawing (#830)
- files: keys typed right after Edit land in order (#832)
- chat: a tool line carries one icon, with no chevron before it (#831)
- notices: the bar clears call controls at once, and flaky specs read a settled page (#829)
- auth: another localhost port cannot open a terminal, and device changes ask for the passkey (#827)
- agents: a pinned agent's row carries no pin mark (#828)
- ui: chips, strips and marks that kept square corners are rounded (#824)
- terminal: the drawer's terminal bar is one slim row with a single plus (#822)
- terminal: the shown terminal's tab carries its own Close (#820)
- requests: a wrapped merge is answered from its notification, and the card shows its JSON (#814)
- terminal: the mouse keeps working in a program after the terminal reconnects (#816)
- ui: one size standard for text, controls and icons (#808)
- ui: a dialog's footer follows its rounded bottom corners (#813)
- terminal: the drawer's terminal has no place line under its tabs (#817)
- files: an open file shows one bar, with find and the offline note out of the way (#815)
- chat: the message box and the text share one centre when the transcript scrolls (#810)
- terminal: an open terminal stays put when you switch agents (#811)
- agents: subagent marks take the soft shapes agents use, and the subagent chip is a pill (#809)
- ui: text scrolls behind the message box, and menus read at the size of their rows (#806)
- ui: the model pill lists the runtimes at once, and the right panel shares the page's ground (#800)
- ui: the wordmark sits on the sky with no pill (#799)
- chat: a message being sent keeps its size and settles to full strength gradually (#798)
- screenshots: the capture opens the grid and the phone terminal the way the app does now (#796)
- chat: the loading skeleton is grey with a hint of the agent's colour (#795)
- requests: the diamond sits with the title only, and the timeout joins the answer row (#794)
- chat: the loading skeleton takes the agent's colour (#793)
- ui: a notification's shadow is no longer cut at the stack's edge (#791)
- ea: the EA chip is one row at rest (#789)
- requests: a request card says each thing once and takes fewer rows (#786)
- mods: reading, applying and skipping an update name the exact version shown (#782)
- requests: an ask for a new secret value shows its own Save and no second Submit (#787)
- ui: the model menu says each thing once, and Rewind's quoted prompt wraps inside its box (#785)
- phone: the sky bar stays under the keyboard, and the header specs follow the moved panel toggle (#784)
- ea: the ready EA chip no longer spells out the call shortcut (#783)
- phone: sideways pages, agent names and quick answers get room; sheets drop a dead handle (#781)
- ui: the sidebar toggle sits beside the workspace selector, not in the sky bar (#778)
- chat: your message is set in the same size as the agent's reply (#777)
- ui: phone screens share one header, one gutter and one type scale (#775)
- requests: notifications keep their arming and height, and only a changed answer holds a tap (#774)
- ui: the workspace selector uses the same type as the rest of the list header (#769)
- db: seti db shape never names values of name, handle or branch columns (#765)
- ea: seti reaches the ea only on its unix socket, never sending its token to a tcp port (#756)
- the evening batch for 12 December, part two (#758)
- the evening batch for 12 December (#757)
- agents: seti roots handles expired shares, closed sockets, stale worktrees and unreadable Docker records (#748)
- e2e: the memory wait specs no longer choose the removed Calm switch (#743)
- sandbox: an agent outside the sandbox no longer inherits Seti's own settings (#742)
- the morning batch for 12 December (#731)
- weather: the clouds follow the day's path across the full-width sky (#728)
- calm: the account row opens its login menu from Status, and the grid drops List (#725)
- e2e: the Blobs line-up spec measures titles once the blobs are drawn (#722)
- e2e: the fresh session spec checks the transcript's order by its text (#719)
- e2e: the fresh session spec measures the transcript once both replies show (#707)
- the second evening batch for 11 December (#706)
- agents: an agent whose runtime session is gone continues in a new one (#705)
- calm: the settings list fades where it scrolls, and the last square controls round (#704)
- calm: the grid bar, side chat, guides, logs and the public share page read Calm (#703)
- calm: request cards, Home's filters and board, imports, rewind and updates read Calm (#702)
- calm: the shared controls, badges and section labels take Calm's shape everywhere (#700)
- calm: the Archive button steps over every row mark, and the phone strip shows a reconnect (#699)
- calm: a quieter agent header, in classic's order and grouping (#697)
- calm: close the layout gaps that kept tests on classic (#696)
- the evening batch for 11 December (#695)
- sandbox: failures and hints point to the narrow fix, not to turning the sandbox off (#686)
- calm: a plain needs-you group, and the workspace as the phone's Agents title (#694)
- calm: one type scale (#682)
- permissions: a review rule holds its call before auto mode can turn it down (#690)
- calm: a plan's progress sits in the agent's header (#691)
- calm: the EA's state sits on its row, Away joins the stats, and the phone strip is the sky alone (#688)
- calm: the SETI wordmark, a settled sidebar top, and agent rows with room (#680)
- agent: the model selector moves an agent to another runtime, and "Continue on" goes (#685)
- notifications: announce Finished only for turns the user started (#677)
- requests: a connection request card drops its credential caption and paste hint (#679)
- calm: a quieter sky bar readout, and Needs you spans the phone's width (#674)
- usage: the account limits specs find the plan meter in the status section (#675)
- chat: a one-line code block wraps instead of scrolling sideways (#670)
- security: plugin defaults and sandbox settings are the user's, and webhooks cannot be starved (#671)
- calm: the phone Requests sheet has one header, and its spec passes on main (#668)
- chat: a code block's copy button copies the code, not the reply (#666)
- calm: tool calls sit closer together in the chat (#664)
- calm: a long plan is one quiet strip, and each request has one frame (#657)
- sandbox: a moved agent starts when its old home held a mount point (#660)
- calm: the sky bar fits the installed app's title bar and folds what has no room (#653)
- storage: a clean empties what is in an agent's /tmp, never the folder itself (#645)
- chat: a group chat message leaves the box at once and shows while it sends (#615)
- e2e: the running-removal fake lets readings in flight finish before it lets go (#640)
- access: say when an agent at Self or Full cannot start agents (#637)
- e2e: long-list fixtures carry the move field (#636)
- neutral defaults for a fresh install (#628)
- ui: the Calm palette spends colour once (#625)
- storage: removing orphans says it is done even when it ends before the next read (#622)
- storage: a root's biggest folders no longer depend on the order folders are read in (#620)
- chat: returning to a chat shows the latest message without replaying what was missed (#614)
- requests: a held call says when it uses an argument the tool does not have (#611)
- sandbox: an MCP server keeps a harmless URL query in the sandbox, and a missing one says why (#606)
- storage: orphans list and remove without waiting for sizes, and measuring resumes (#603)
- access: an agent's Docker stops for a nearly full disk, not at 10 percent free (#601)
- access: the access edit view scrolls as one page, however long the lists (#600)
- archive: an archived agent can be marked seen, and request specs leave nothing behind (#599)
- e2e: no test agent starts a real Docker engine, so shard teardown can remove its folder (#595)
- access: an MCP server whose plugin is off for the agent says how to turn it on, not that it failed (#591)
- sandbox: no ssh-agent starts once its process stops them, and the node stops its own (#589)
- ui: the agent settings sheet fades where a tab scrolls, and Credentials stacks (#588)
- sandbox: one ssh-agent per agent, stopped with it (#583)
- sandbox: read the host's ~/.claude.json once per sandbox build (#579)
- threads: a WhatsApp group an agent watches delivers its messages (#581)
- dreams: log one line when a dream starts and one when it ends (#578)
- ci: the install check needs no outside download to pass (#577)
- ea: coming back to the EA page checks its history even before the Agents page loads (#576)

### Performance

- agents: long archived, storage and share lists stay quick (#633)
- agents: a long subagents list opens without freezing (#631)
- storage: removing orphans takes seconds, not minutes (#607)

## 0.1.0 - 2026-12-08

Mod API 1.39.0.

The first versioned release of Seti. It lists what landed since versioning began.

### Features

- pad: several pads as tabs (#567)
- sandbox: allow a host pattern, and edit a host request before allowing it (#531)
- egress: destructive GitHub changes ask first (#525)
- install: install and upgrade from verified release archives with a seti command (#520)
- release: installable release archives, built and tested on every PR (#516)
- requests: Away has two modes, Hold and Flow (#506)

### Fixes

- pad: tabs live in the pad's one header row (#568)
- prs: a push inside a heredoc or to a branch with a space no longer confuses which PR an agent pushed to (#561)
- sandbox: building an agent's mounts no longer blocks the server (#565)
- prs: a gh command quoted inside echo text no longer counts as naming a PR (#559)
- audit: gh api writes, forks, transfers and locks are recorded as outward calls (#558)
- permissions: the command guard sees the commands it refuses behind more wrappers and stand-ins (#548)
- weather: a new install fetches no weather until the user turns it on (#538)
- slack: a message's line breaks reach Slack as the request showed them (#557)
- chat: your messages step aside while a request card is under them (#547)
- permissions: the command guard reads quotes (#546)
- settings: the Away message row keeps its label on one line (#537)
- egress: a merge the user allowed is not asked about again (#530)
- dreams: a dream's file scan runs off the server's main thread (#529)
- egress: writes to GitHub follow the user's rules, with no built-in allowlist (#528)
- install: the shipped service units are neutral templates the installer fills in (#527)
- egress: ordinary GitHub writes pass, a merge asks in plain words (#523)
- egress: a left-out local MCP server signs no requests, and answers say what the proxy set (#515)
- permissions: a very long command can no longer stall or crash the server (#517)
