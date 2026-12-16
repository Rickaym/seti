# Contributing to Seti

TLDR: work on a branch, open a PR with a conventional commit title, and run the checks and tests of
the files you changed before every push; CI runs the rest. [CLAUDE.md](CLAUDE.md) lists the principles and hard rules
every change respects, for people and agents alike; this page is the reference behind them: setup,
workflow, tests, recipes, the security checklist, the UI rules and how changes reach users.

Seti is a self-hosted control room for coding agents on any runtime: Claude Code, Codex or Gemini.
People read it on a phone between other things, so every screen answers "what needs me?" first, and anyone who can
drive its API can run commands as its user, so least privilege comes before convenience. Most
review comments trace back to one of those two facts.

## Getting set up

[docs/setup.md](docs/setup.md) installs Seti and its dependencies, and its
[Development](docs/setup.md#development) section covers running it from a clone. For development
you need:

- Node 24 and pnpm through corepack (`corepack enable pnpm`).
- PostgreSQL 16, with a role for your user that can create databases
  (`sudo -u postgres createuser --createdb "$USER"`). Tests clone a template database per test file
  and drop it afterwards; set `SETI_TEST_DATABASE_URL` to use another server.
- Redis for the cache tests: `scripts/install.sh --with-redis` sets up Seti's own instance, or set
  `SETI_TEST_REDIS_URL` to one you run.
- uv, which `pnpm check` uses for the EA's checks.
- bubblewrap and socat for the agent sandbox, which the installer adds on Linux.
- Playwright's Chromium for the e2e suite: `pnpm --filter @seti/e2e exec playwright install chromium`.

Then:

```sh
pnpm install                       # also installs the git hooks
NODE_ENV=development pnpm start    # or pnpm dev:server and pnpm dev:ui for reloads
```

Development mode creates its own tokens in `~/.seti/dev-credentials`; sign in with
`local-token-user` from there. Give a second instance its own `SETI_HOME`, port and
`SETI_REDIS_URL=off` so it never shares a live one's data.

## Workflow

For anything larger than a fix, open an issue first and describe the problem it solves. A feature
that does not earn its place gets a plain no, and hearing it before the code exists saves everyone
time. The same goes the other way: when a review asks for something you think is wrong, say so.

1. Branch from `main`. Never commit to `main` directly.
2. Make the change with its tests and docs. Keep one concern per PR.
3. Run the checks, unit tests and e2e specs of the files you changed, then push and read CI's result.
   `pnpm check` runs everything, for a machine with cores to spare.
4. Open a PR. Push new commits for review fixes instead of rewriting history; never force-push a
   branch someone else works on. The squash merge folds them into one commit anyway.
5. Resolve each review thread once a pushed commit fixes it. Leave a thread you dispute open and
   reply with your reasoning.

## Commits and PRs

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/); commitlint
checks each one in the `commit-msg` hook, and CI checks the PR title the same way. Use the types
the log already uses (`feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `ci`, `chore`) and a scope
when one area owns the change, such as `terminal`, `files`, `shares`, `channels`, `ea`, `prs`,
`settings` or `phone`. Header and body lines stay within 100 characters, so wrap the body by
hand. Mark a breaking change with `!` after the type or a `BREAKING CHANGE:`
footer.

Merges are squash-only, so the PR title becomes the one commit on `main` and the line users read
in What's new. Write it as the outcome for the user, in everyday words: "feat(terminal): pinch and
Ctrl+= font size, remembered per device", not "feat: add font size handler".

A PR description starts with a short paragraph saying what changes and why. For a feature, a
"What changes for the user" section comes next; then sections as the change needs them, such as
"Security model", "Storage" and "Tests". Describe what the code does now, not how you got there,
and leave out notes addressed to reviewers or to yourself: the description is part of the record.

## Gates

`pnpm check` runs every gate CI runs on Node code, in this order: Prettier, the ASCII and YAML text
check, the landing page build (`pnpm check:site`), TypeScript, ESLint with zero warnings, knip,
the unit tests, the EA's ruff, pyright and pytest, and the UI build. The git hooks run a fast
subset: Prettier, ESLint and the text check on staged files before a commit, commitlint on the
message, and `pnpm knip` before a push. CI runs the type check. Never skip them with `--no-verify`.

`pnpm typecheck` runs TypeScript 7 (`typescript7` in the root `package.json`) through
`scripts/typecheck.mjs`, one project after another: the root and every package with a
`check-types` script. It runs single-threaded outside CI, since several checkers per project need
more memory than a shared machine has. TypeScript 7 has no compiler API, so typescript-eslint,
editors and each package's own `check-types` script keep TypeScript 6, and mods built outside this
repository need only TypeScript 6.

`pnpm lint` runs ESLint once per TypeScript project, each directory with a `tsconfig.json`, through
`scripts/lint.mjs`. Typed linting keeps every project it opens in memory until the process ends, so
one process per project keeps the peak at the largest project instead of the sum of all of them.
Up to four projects lint at once, fewer when the machine has fewer cores or less than 4 GB of memory
per process, and each project's output prints in one piece when it ends.

Outside CI, `pnpm lint` keeps an ESLint cache per project in `node_modules/.cache/seti-lint` and
lints again only the files whose content changed. A change to the ESLint config, a rule in
`eslint/`, a tsconfig, Node or a root dev dependency such as ESLint, a plugin or TypeScript drops
the whole cache. `pnpm lint --changed` lints only the files that differ from `origin/main`,
committed or not, and untracked ones. Both are for the local loop and can pass where CI fails: a
typed rule can change its verdict on a file you did not touch when a file it reads types from
changes, and neither the cache nor `--changed` sees that. CI runs the full lint with no cache, and
its result decides.

With several worktrees, a seed saves each new one its cold first check. `pnpm seed refresh` keeps
one seed per repository, a worktree of `origin/main` under `~/.cache/seti-seed` (or
`$XDG_CACHE_HOME/seti-seed`), and runs `pnpm install`, `pnpm typecheck` and `pnpm lint` in it so its
tsbuildinfo files and ESLint cache are warm; run it again after `main` moves. In a new worktree,
after `pnpm install`, `pnpm seed` copies the tsbuildinfo files and the ESLint cache it lacks from
the seed. It copies and never links, so a worktree cannot change the seed, and a stale seed only
costs time, since TypeScript and ESLint check again every file whose content differs.

CI adds `pnpm audit`, a gitleaks scan of the PR's commits, the browser specs the change can affect
in up to twelve shards and again in up to six split-mode shards, the EA's checks, the Android build,
and the release archive and installer tests. A PR merges only when all of it passes. On CI a failed
e2e spec runs once more; one that passes on that retry is reported as flaky, so fix it rather than
leave it.

CI runs each job only when the change touches files that job reads. `scripts/ci-changes.sh` maps
the changed paths to the jobs: a docs-only change runs the static checks and the archive, an EA
change skips the browser suite, and a release PR, which changes only the version and the
changelog, skips lint and e2e. A change to `shared/`, a lockfile, the workflows, the root
`package.json` beyond its version, or a path the script does not know runs everything. The `gate`
job passes only when every job that should run passed and every other one was skipped, so it is
the one check to require. When a test starts reading a file from another area, add that path to
the job's pattern in `scripts/ci-changes.sh`.

Within the browser suite, `scripts/ci-select-e2e.mjs` picks the spec files a pull request can
affect, and the number of shards follows from their measured times. It reads the impact map, which
records the `ui/src` files whose functions each spec ran. Every run on `main` and a nightly run
execute every spec with V8 coverage and save the map to the Actions cache, where pull requests and
merge queue runs find it; without a map, every UI change runs every spec. The rules:

- A changed spec runs itself. A changed helper in `e2e/tests/support` runs the specs that name a
  declaration the change reaches, directly or through other helpers; a change to a bare statement,
  or a new helper, runs every spec that imports it.
- A changed UI file runs the specs that ran its functions, and also the specs of its importers when
  the change reaches an exported value or a bare statement, such as a table of labels. A file the
  map has not seen, new or never run, runs the specs of its nearest importer that any spec ran.
- Everything runs for a change to `server/`, `shared/`, `mods/`, `packages/`, styles, theme tokens,
  `ui/src/components/ui/`, the app entry, a UI file at least three quarters of the specs run
  (`GLOBAL_SHARE` in `scripts/lib/e2e-select.mjs`), a UI file the map has not seen with no importer
  it has, a helper no spec imports, the suite's config, any `package.json` or lockfile, build files,
  workflows, the selection scripts, a path the selection does not know, and when there is no map or
  it is more than four days or 300 commits old.
- When a UI file decides the selection, the specs whose own file or helpers changed since the map
  was built run too, and so do the specs of the file's direct importers that changed since then.
- A small smoke set and every spec the map has not seen yet always run.

The `changes` job summary lists each changed file and the rule that picked its specs. When a spec
fails on `main` that the selections of recent commits left out, the `e2e missed specs` job names
it; add the file and the spec to `e2e/impact-overrides.json` so the two always run together.

`--shard` splits whole spec files by the seconds each took on CI, kept in `e2e/shard-times.json`,
so every shard ends at about the same time; a file it has no time for counts by its test count, and
CI checks that the shards together list every test. Each CI run uploads the times it measured as
`e2e-times-*` artifacts. When the shards drift apart, refresh the file from a green run:

```sh
gh run download <run id> --pattern 'e2e-times-*' --dir "$TMPDIR/e2e-times"
node scripts/e2e-shard-times.mjs "$TMPDIR/e2e-times"
```

The lint rules that surprise people most:

- `seti/comment-style`: a comment is one line of ASCII under 100 characters; consecutive line
  comments and multi-line block comments fail. Docstrings (`/** ... */`) are fine.
- `seti/no-raw-colour`: UI code uses theme tokens, never palette classes, hex values or colour
  functions.
- `max-lines` 400 per file, `complexity` 15, `max-params` 4 and `max-depth` 4. Split the code; do
  not disable the rule.
- `import-x/no-default-export`, no enums (a union of string literals instead), no `for...in`, and
  `strict-boolean-expressions`.
- Every `eslint-disable` needs a description after `--`, and an unused one fails.

## Tests

Unit tests use Vitest next to the code (`server/src/*.test.ts`, `ui/src/**/*.test.ts`). Run one
file while you work:

```sh
pnpm --filter @seti/server exec vitest run src/shares.test.ts
pnpm --filter @seti/ui exec vitest run src/lib/failure.test.ts
cd ea && uv run pytest tests/test_tools.py
```

Route tests call `createApp().request(...)` with the user's test token from `server/src/test-auth.ts`
and assert on the response and on the audit events it recorded.

The e2e suite runs the built UI against a real Seti per worker, each with a scratch home, database
and tokens, and fakes for Claude Code, `gh` and the planner from `e2e/tests/support/`. It never
touches a running instance. Build first, then name the specs:

```sh
pnpm build
pnpm e2e share-links                       # desktop and both phones
pnpm e2e share-links --project=desktop     # one project
pnpm e2e share-links --project=pixel-7
```

Playwright has three projects. `desktop` runs every `*.spec.ts` at 1440 by 900. `iphone-15` and
`pixel-7` run every `*.phone.spec.ts` with the phone's viewport, touch and user agent. A UI change
gets a phone spec beside its desktop one, because every flow must work on a phone. A phone spec
checks a 44px touch target with `expectTouchTarget` from `e2e/tests/support/phone-layout.ts`, which
reads the box once animations end, never with `boundingBox()` directly.

Every spec ends with a reach check that the test fixture runs on the page the spec left
(`e2e/tests/support/reach-check.ts`): every visible control has an accessible name, every control
on a phone project takes taps on at least 44 by 44 pixels (padding, a label and an absolutely placed
`::before` or `::after` count, and a link in running text is exempt), no clipping box cuts off
content that no scroll can reach, and no small filled chip, badge, dot or tile (under 40 pixels
tall and narrower than half its parent) keeps four square corners. On a phone it also checks that nothing scrolls sideways and that
every page header (`data-slot="page-bar"`, which `CalmPageBar` sets) is 56 pixels tall with its
title in `PAGE_TITLE`, the subheading step in the heading face. Give a small control the `touch-hit` utility, which centres a 44
pixel tap area on it on touch screens. A deliberate exception goes in
`e2e/tests/support/reach-allowlist.ts` with a one-line reason; keep that list short.

Workers default to half the cores, at most four; `SETI_E2E_WORKERS` sets them. Failed runs leave
traces and the HTML report in `e2e/playwright-report`
(`pnpm --filter @seti/e2e exec playwright show-report`).

The README's screenshots come from `e2e/screenshots/`, a separate Playwright config that seeds
fictional demo data, stops the clock and writes WebP frames to `docs/screenshots/`. After a change
to a page the README shows, run `pnpm screenshots`; frames that only differ by antialiasing stay as
they are. The same run retakes the Play listing graphics in `android/play/listings/`;
`SETI_SHOTS_ONLY=<name>` retakes only the README frames whose names contain it, and
`SETI_SHOTS_ONLY=play` only the Play graphics.

## Code map

- `server/src/`: the Node server (Hono). `app.ts` builds the app and mounts every router;
  `runner.ts` is the session API: `session-control.ts` checks each send and commands the node,
  `session-host.ts` owns the open sessions, which it starts through the runtime adapter in
  `runtimes/` from the spec `session-spec.ts` builds and `session-setup.ts` hands over, and
  `session-ingest.ts` stores what they report over the typed link in `node-link.ts`, with their
  state in `session-mirror.ts`. Decisions inside a turn are asks the node sends: `runtime-host.ts`
  asks, `turn-asks.ts` answers, and `session-tools.ts` serves the tools Seti hands a session;
  `tasks.ts` starts tasks. Only the Claude adapter (`runtimes/claude/` here and in `shared/src/`)
  imports the Claude Agent SDK, types included: `eslint/sdk-fence.js` enforces it and lists the
  files still allowed, each with the stage that removes it.
- `server/src/routes/<area>.ts`: one router per area.
- `server/src/store/`: SQL. `<area>.ts` holds typed queries, `schema-<area>.ts` the migration SQL,
  and `schema.ts` the ordered `MIGRATIONS` list.
- `server/src/seti-tools/`: the Seti tools an agent gets; `levels.ts` says which at each Seti control
  level.
- `server/src/share-preview/`: share page renderers; `converter.ts` runs external converters in a
  sandbox.
- `server/src/channels/`, `pollers/`, `reminders/`: webhooks, poller scripts and reminder scripts,
  all feeding one event path.
- `server/src/demo/`: the public demo, its route allowlist, process seal and fakes; the normal
  server never imports it. See [Public demo](docs/demo.md).
- `shared/src/`: zod schemas and types for requests, responses and rules both sides apply.
- `ui/src/`: the React UI. `panels/` holds the views, `panels/settings/` the settings pages (listed
  in `pages.ts`), `components/ui/` the shadcn components and `components/theme/themes/` the colour
  tokens.
- `mods/`: the mods bundled with Seti, one package each, and `packages/mod-api/`, the only part of
  Seti they import. See [Building a bundled mod](docs/mods.md).
- `ea/`: the Executive Assistant, a Python process (pipecat) that acts only through Seti's API.
- `e2e/`: the Playwright suite. `android/`: the Kotlin app with widgets. `deploy/`: systemd units,
  the health check and the demo's container. `scripts/`: installer, upgrade and repo checks.
- `docs/`: the [protocol](docs/protocol.md), which specifies Seti's behaviour as numbered
  requirements; [setup](docs/setup.md) for installing and operating it; [mods](docs/mods.md) for
  extending it; [implementation](docs/implementation.md), which maps the protocol to the code;
  [security](docs/security.md) for operator security policy; and the [public demo](docs/demo.md).

## Recipes

### Add a route

1. Define the request and response shapes as zod schemas in `shared/src/<area>.ts` and export them
   from `shared/src/index.ts`.
2. Put the SQL in typed functions in `server/src/store/<area>.ts`.
3. Write the handler in `server/src/routes/<area>.ts`. Check bodies with `validJson(schema)` and
   params with `valid('param', schema)`, matching ids with an anchored pattern. Answer with
   `ok(c, data)` and throw `HttpError` for a refusal.
4. Mount the router in `createApp` in `server/src/app.ts`. Paired devices reach nothing new; only
   `DEVICE_ROUTES` opens a route to them.
5. Record every change with `audit.record`, with a new kind in `AUDIT_KINDS` in
   `shared/src/audit.ts` and a summary a person can read. Keep secret values out of the detail.
6. If the route touches security settings or secrets, refuse the EA with `notEa` or `eaReadOnly`
   and agents' Seti tools with `refuseAgent` from `server/src/ea-guard.ts`. Otherwise give the EA a
   tool for it in the same PR (below).
7. Declare it in `server/src/seti-tools/route-coverage/`: the EA tool that calls it, the route it
   does the same as, or why the EA and agents do not get it (`user` with a principle, `ui` or
   `plumbing`). `parity.test.ts` fails on an undeclared route, on a tool that does not exist or
   never calls the route, and when the number of known `gap` entries differs from `GAPS_LEFT`.
8. Test it in `server/src/routes/<area>.test.ts`, and call it from the UI with `apiGet`, `apiPut`
   and the rest of `ui/src/api.ts`.

### Add a setting

1. Find the settings page that already covers the concern and add a card there; a new page is the
   last resort. A new page goes in `ui/src/panels/settings/pages.ts` with an icon and keywords for
   the command palette.
2. Store it in Postgres: a migration for its table or column, typed functions in the store, and
   its default in `shared/src/<area>.ts`. Use an environment variable only for what Seti needs
   before the database is up, and add it to the configuration tables in `docs/setup.md`.
3. Serve it with a GET and a PUT route, audited (see Add a route).
4. Build the card from `SettingsCard` and `SettingRow`. An on/off choice is a switch. A setting
   that narrows access starts at the safe value, and its off state looks normal, not red.
5. Give the EA the setting by extending the tool it already has for that area, as the CPU cap
   joined `get_memory_cap` and `set_memory_cap`, unless it is a security setting.
6. Cover it with a desktop and a phone e2e spec; the whole page must work on a phone.

### Add an EA tool

The EA sends its whole tool list on every call, and the model takes at most 128 tools, so first
look for a tool to extend with an argument. `ea/tests/test_tools.py` fails past the cap.

1. Declare a `ToolSpec(name, description, properties, required)` in the area's module in
   `ea/src/seti_ea/` and add it to `TOOL_SPECS`, `ACTION_SPECS` or `SETTINGS_SPECS`.
2. Implement it through `SetiClient` (`seti.py`), calling the same routes the UI calls, so the
   change is audited as the EA's.
3. A tool that changes something takes a `confirmed` argument, checks `await gate.cleared(...)` with
   a `gate_key` of the exact change, and returns `ask(...)` from `gate.py` until the user said yes.
   Seti stores the question, and a yes reaches it through `confirm_asked` or a notification.
4. Give agents with Full Seti control the same tool in `server/src/seti-tools/` with `setiTool(...)`,
   added to `catalog.ts`, or list it in `NOT_FOR_AGENTS` in `parity.test.ts` with the reason.
5. Test it in `ea/tests/`; `pnpm check:ea` runs ruff, pyright and pytest.

No tool, for the EA or for agents, answers permission requests, changes permission rules, or
shares or publishes anything; `parity.test.ts` fails on such names.

### Add a migration

1. Write the SQL as an exported constant in `server/src/store/schema-<area>.ts`, with a docstring
   saying what it adds.
2. Append `{ version: <next>, name: '<snake_case>', sql: <CONSTANT> }` to `MIGRATIONS` in
   `server/src/store/schema.ts`. Add `run` for data moves SQL alone cannot make; it runs in the
   same transaction.
3. Never edit, renumber or reorder a migration that has shipped. Seti applies pending migrations at
   startup, in order, in one transaction under an advisory lock.
4. Prefer additive changes (new tables, nullable or defaulted columns), so the previous release
   still runs on the new schema when an upgrade rolls back.
5. Test a migration that moves data with a `*-migration.test.ts` that seeds the old shape.
6. CI's `migrations on real shapes` job runs every new migration on databases filled to the shapes
   in `server/test/db-shapes/`, and fails when one breaks on their rows, would take over 60
   seconds at a shape's full size, breaks the audit chain or leaves rows a store reader cannot
   parse. Run it locally with
   `SETI_SHAPE_JOB=1 pnpm --filter @seti/server exec vitest run src/migrations-on-shapes.test.ts`.

### Add a database shape

The `migrations on real shapes` job is only as good as the shapes in `server/test/db-shapes/`, so
an install that has run for a while is worth a shape at each minor release.

1. On the install, run `seti db shape --out ./db-shape.json`. It reads the database in one
   read-only snapshot and writes the file; it sends nothing.
2. Read the file. It holds Seti's table and column names, rounded counts and shares, lengths,
   time formats, number ranges as powers of ten, JSON key skeletons and only Seti's own words as
   values ([Security](docs/security.md#database-shapes) states the rule). If anything reads like
   your data, do not share the file; open an issue about the column instead.
3. Name it `<yyyy-mm>-<name>.json` after its `taken` month and add it to `server/test/db-shapes/`
   in a pull request. The job fills a database to it and runs every later migration.
4. Keep the newest three shapes taken on installs, plus `large.json`, and drop the oldest in the
   same pull request. The job refuses only an invalid shape, such as one taken at a migration no
   entry has, so an old shape never blocks a merge.

`large.json` is synthetic: `syntheticShape` in `server/src/db-shape-synthetic.ts` made it from the
schema at migration 180 with large row counts. `2026-12-demo.json` was taken by
the code behind `seti db shape` on a test database seeded with Seti's demo content, not on an
install.

### Add a share preview type

1. Write a renderer in `server/src/share-preview/<type>.ts` that returns a `RenderedPreview`: the
   page body, a label such as "PDF, 12 pages", a note on what it leaves out, an error, and an
   optional card thumbnail.
2. Route the file to it from `byType` in `render.ts`, by kind or extension. A new extension's kind
   goes in `EXTENSION_KINDS` in `shared/src/files.ts`.
3. Escape all file content with `escapeHtml`. The page has no script and loads nothing from
   elsewhere; images go through `imageSlots()`, which stores them with the share and caps their
   count and size.
4. Run any program that parses the file through `server/src/converter.ts`, which sandboxes it with
   no network and caps its memory, CPU time, output and run time. Never spawn a converter directly.
   A failed run falls back to the source or the download with a message.
5. Test with fixtures in `share-preview/converters.test.ts` or `text-previews.test.ts`, extend the
   `share-previews` e2e specs.

## Security review

Every new route, tool, page, process or path gets these questions before review. The answers go
in the PR's "Security model" section when the change adds surface.

- Who can reach it: the signed-in user, the EA, agents at Seti control Self or Full, paired devices, or
  anyone? Security settings and secrets stay the user's. A path that answers without a login needs
  an exact anchored pattern, a handler that reads only the database, a rate limit per client and
  the same 404 for every miss.
- Does it start off? New access, such as a host, a key, a capability or a public surface, is off
  until the user turns it on.
- Is every input checked with zod, with sizes capped and ids matched by anchored patterns?
- Does a path resolve its symlinks and stay inside its root, with hidden paths and Seti's own data
  refused? Folders are removed only through `owned-dirs.ts`.
- Does a process run with an argument list and no shell, refuse values that start with `-`, pass
  targets after `--` and stop at a time limit? Untrusted files are parsed only in the converter
  sandbox.
- Can a secret leak? Secrets are sealed in the secret store, never returned to the browser, never
  put on a command line or in an agent's environment, and never enter a sandbox; the egress proxy
  adds them. Logs, transcripts and audit details carry no values (`server/src/scrub.ts`).
- Is every change audited with its actor?
- Does a served page set the security headers, run no script and drop cookies?
- Does `docs/protocol.md` state the new rule, and does `docs/security.md` say what an operator
  must now know?

Report a vulnerability through GitHub's private vulnerability reporting on
[rickaym/seti](https://github.com/rickaym/seti), never in a public issue.

## UI rules

- Labels are one or two words with a lucide icon ("Import", not "Import sessions"); detail goes
  in a tooltip. People remember actions by their icons.
- A tooltip is a `Hint`, never a native `title` (an iframe's `title` names it and stays). `Hint`
  opens on hover, keyboard focus and a long press on a touch screen, so the detail reaches a
  phone; screen readers get its text as the control's description, and the shortcut guide's
  Touch section tells phone users about the long press. A control under a `Hint` acts on the
  tap's release, never on touch-down (menus included), so a long press only explains. Give `Hint` `slow` on a whole row or a cut-off text, where a quick tooltip would follow
  the pointer. A setting row's detail is its visible description line, a reason someone needs to
  decide goes in `InfoTip` (one tap), and an action's consequence is visible text beside it, never
  only a tooltip.
- An on/off setting in a settings row is a switch at the row's right. A pressed toggle button is
  for a mode in a toolbar or a header, or one of several modes in a row of buttons. Neither is
  ever a select.
- A row whose value is a list, a control of several parts, a long path or anything that wraps or
  is cut off at phone width stacks: its label on top, its value below at full width (`stack` on
  `SettingRow` and on the agent settings' `Row`). A row with one short value or one switch keeps
  them side by side. A stacked value is never cut off.
- Every flow works on a phone, configuration included. Touch targets stay large enough for a
  finger, and nothing scrolls sideways.
- A settings page longer than about two phone screens keeps the settings people change at the
  top, open, and folds the cards they mostly read: diagnostics, usage, history, long lists of
  what exists, and advanced rules (`fold` on `SettingsCard`). A folded card shows its title and
  Show, remembers being opened in this browser, and opens by itself when a link, a card redirect
  or the browser's find lands in it.
- Needs you holds the agents that cannot go on without the user, each with a reason line, and the
  status bar shows one "N need you" item. Every new kind of stall goes through
  `server/src/task-blocked.ts`. A failing CI run shows on the agent's PR chips instead.
- An agent that fails while the user looks elsewhere raises a toast that stays until dismissed.
- A least-privilege state is muted, never red and never styled as an error. Colour marks what an
  agent can reach.
- Answering a request: the affirmative is the filled button with a check, Always (where offered)
  an outline button with a double check beside it, and the negative an outline button with an X.
  The affirmative sits at the reading end of its row: first in a card, whose buttons align left;
  last in a notification, toast or dialog, whose buttons align right. The words are Allow and Deny
  for what an agent asks to do (Approve for its plan), Approve and Reject for a knowledge note, and
  a plain-words request's own (Yes, Send, No).
- No single-key shortcuts. Esc closes and stops, Ctrl+K (Cmd+K on a Mac) opens the palette, and
  other navigation uses modifier combos. The Vim mode mod (`mods/vim/`), off until the user turns it
  on, is the one exception, and it binds nothing destructive.
- Restart and Archive sit in the footer of the agent's settings, each with a line saying what it
  does to the agent. Archive is also on each row of the agent list, on hover or keyboard focus, and
  the list menu's Archive agents keeps it on every row for touch screens. Archiving from a row asks
  nothing, since its toast offers Undo.
- A hand-built control (a whole-row button, a link styled as a chip) shows keyboard focus with
  the `focus-ring` utility, or `focus-ring-inset` inside a scroller that clips; the ui primitives
  keep shadcn's own ring.
- A name renamed in place (an agent, a terminal, a pad, a page title) uses `InlineEdit`: Enter or
  leaving the field keeps it, Esc puts it back, and a blank or unchanged name changes nothing.
- A short state or kind on a row (running, failed, Built-in, installed) is a `Badge`
  (`ui/src/components/ui/badge.tsx`): muted or outline for a kind, running, success, warning or
  destructive for a state, primary for Seti's own; `strong` fills it for the state that needs the
  eye, such as a running agent. Names, links and counts are not badges.
- Components come from `ui/src/components/ui` (shadcn) and colours from the theme tokens, so every
  theme and both modes work.

## Docs and writing

Docs record what the code does not make obvious. `docs/protocol.md` is the one description of
Seti's behaviour: a PR that changes behaviour updates its requirements, adding a new id rather than
reusing one. The other docs cover only installing, operating and extending Seti and how the code
implements the protocol; they link a requirement instead of restating it. Write prose first, in plain declarative English
and the present tense, with the answer or outcome in the first sentence. Use a table only to
compare things and a list only for separate items; give a long doc a TLDR. Name real files,
commands and settings, and refer to a settings page by its area rather than its exact path.

The same rules apply to UI copy, commit messages and PR descriptions: whole sentences, everyday
words, no hedging, no marketing, and no notes addressed to the team. Every tracked text file is
ASCII and YAML carries no comments. Prettier keeps the line breaks in Markdown, so wrap prose near
100 columns yourself.

## Releases and the changelog

`main` is where every change lands, and releases mark points on it with semantic versions. The
root `package.json` holds the one product version; `pnpm release` writes it into `ea/pyproject.toml`
and `ea/uv.lock` too, and the mod API keeps its own version in `shared/src/mods.ts`, which each
release names. Because each PR lands as one squashed commit, its title decides the release: `fix`
and `perf` make a patch release, `feat` a minor one, and `!` or a `BREAKING CHANGE:` footer a major
one; before 1.0 a breaking change raises the minor version. `chore`, `docs`, `test`, `refactor`,
`ci` and dependency bumps make no release on their own.

After each push to `main`, the release workflow keeps one PR open on the `release/next` branch,
titled `chore(release): X.Y.Z`. It sets the version and adds the release's section to
`CHANGELOG.md`: upgrade notes first, then Features, Fixes and Performance. The PR carries the `hold`
label, so only a maintainer merges it; merging it tags `vX.Y.Z` and publishes the GitHub release
with the same notes. When a change asks something of whoever upgrades, such as a long migration, a
setting to flip or a re-pair, give one of its commits an `Upgrade-note:` footer; the line becomes an
upgrade note. Settings, About reads the same commits with the same rules, so What's new and the
changelog agree.

Each release attaches `seti-X.Y.Z.tar.gz`, `SHA256SUMS` and a build provenance attestation. The
archive is a ready-to-run tree: the server source that tsx runs, the built UI, the shared packages,
bundled mods, the EA, deploy units, the install scripts, docs and licence, plus `release.json` and
`changelog.json`, which stand in for git so About shows the release and its history. Tests, e2e,
the Android app and development tooling stay out; production dependencies install from the lockfile
on the machine. `pnpm release:archive` builds the same archive locally in `dist/release`, byte for
byte the same for the same commit. CI builds it on every PR that changes what it holds, unpacks it
in a clean container, starts Seti from it against a fresh database and checks its health.

Installs from a release run that archive: `scripts/install.sh` downloads and verifies it, unpacks
it into `~/seti/releases` and links `~/seti/current`, and `seti upgrade` and `seti rollback`
(`scripts/seti`, `scripts/upgrade.sh` and `scripts/release.sh`) move between releases. A clone
keeps upgrading from `origin/main` with `scripts/upgrade.sh`. CI runs the real one-liner against
releases served from the runner, upgrades, forces a failed health check that must roll back, and
rolls back by hand. See [Upgrading](docs/setup.md#upgrading).

Maintainers release the Android app with `pnpm android:release` to Firebase App Distribution, which
tags `android/v<version>-<n>`, and with `pnpm android:release --play` to Google Play, which tags
`android/play/v<version>-<n>`.

## License

Seti is licensed under the Apache License 2.0. A contribution submitted for inclusion is licensed
under the same terms, as section 5 of the license states.
