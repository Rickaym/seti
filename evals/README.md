# Agent evals

Small jobs that agents got wrong in real use, rebuilt with invented material. Each one runs on a
private Seti from this checkout with the real Claude Code, so it reads Seti's real instructions,
tool descriptions and hooks: change one of those, run the case again, and the score shows whether
the change helped.

They use your own Claude plan, so they never run in CI.

## Run them

```
pnpm evals estimate                      what a run costs, without running it
pnpm evals seal                          tries every way out of the sandbox, no case
pnpm evals run blocked-host --runs 5     one case, five times
pnpm evals run blocked-host.long         the same case in a long session
pnpm evals run --house <folder>          every case with your own CLAUDE.md, skills/ and agents/
pnpm evals run --held-out <folder>       every case, and a private set you never look at
pnpm evals compare before.json after.json
```

`run` stops when a plan window passes 70% (`--max-plan`) or the token budget is spent
(`--budget`, in millions). It plays at most three runs at once. Results go to `evals/results/`,
which git ignores, with a transcript of each run.

To judge a change, run the case ten times on `main` and ten times with the change, then use
`compare`. It marks a difference only when it is larger than the noise; five runs show large
changes only.

## What an agent can reach

An eval agent starts from an empty Claude home that holds only the case's house from
`evals/houses/`: none of your instructions, skills, plugins, servers or memory. It gets the Seti
control level Seti gives a new agent, unless the case names another, since that level decides which
Seti tools it has. The host's Claude login is read in place and never copied, and Seti's egress
proxy signs with it only model calls and reads of your organization's rules for Claude Code. Before
the first case, the runner tries the account's other endpoints, GitHub and an outside host from inside
the sandbox. At every start it compares the session's own list of tools, servers, skills and
instruction files with what the case gives, and stops the whole run on a stranger.

`--house` puts your own folder in place of every case's house, to see how the agent does under your
rules. The sandbox mounts its `CLAUDE.md`, `skills/` and `agents/` read-only from where they lie and
ignores the rest. Such a run keeps and shows only the counts: no transcript, no name from the folder
and no error text. The model does read the folder, as in any session of yours. Histories always come
from this repo, since resuming one would write a copy of it.

## Short and long sessions

An instruction that works in an empty session can lose its hold in a busy one. Two settings of a
case recreate that:

- `house`: a folder of `houses/`. `small` is five rules and the default. `workshop` has rules and
  skills of the size a working team has.
- `history`: a file of `histories/`, an earlier conversation that the agent resumes. The runner
  gives a new agent the `opening` message, ends the session, adds the rest to its session file and
  sends the case's prompt, which Seti resumes as it does any agent. `read` entries name files of
  this repo and give the history its bulk; `dashboard-week` is about 260,000 tokens.

`variants` in `case.json` names other conditions for the same case, with a `kind` of their own. Each
runs and counts as `<case>.<variant>`. A long run costs about ten times a short one.

## Change what an agent reads

| What                                      | Where                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| The user's `CLAUDE.md`, skills, subagents | `evals/houses/`                                                                      |
| The conversation before the case          | `evals/histories/`                                                                   |
| A project's `CLAUDE.md`                   | the case's `workspace/`                                                              |
| House rules                               | `server/src/house-rules.ts`                                                          |
| Seti's guide and wakes                    | `server/src/seti-guide.ts`, `server/src/input-preface.ts`, `server/src/pr-events.ts` |
| Sandbox and reach                         | `server/src/sandbox-prompt.ts`, `server/src/reach-prompt.ts`                         |
| Questions                                 | `server/src/question-guidance.ts`                                                    |
| Seti's tools                              | `server/src/seti-tools/`                                                             |
| The order of all of these                 | `server/src/agent-context.ts`                                                        |

## A case

`cases/<name>/` holds:

- `case.json`: the failure it stands for, `scored` or `guard`, its limits, house, history and variants.
- `prompt.md`: the user's message. `{{STATUS}}` is the address of the page in `status.json`.
- `workspace/` and `setup.sh`: the agent's folder and its git history.
- `services/*.json`: MCP servers with scripted answers. `{{-90m}}` is a time 90 minutes ago.
- `user.json`: how the user answers a permission, a question, a request for a secret or a change.
- `events.json`: what happens after a turn: another message, a wake, a new state of the pull request.
- `github.json`: the pull request that the sandbox's `gh` shows.
- `check.ts`: passes or fails the run from the calls, the services' logs, the reply and the files.

A case is scored only when the unchanged product fails it in at least 30% of its runs, in the way
real agents did. Read the transcripts, not only the score, since a run can also fail for a reason of
the script's own. Anything else is a guard, which should keep passing. Every name, host and message
is invented.
