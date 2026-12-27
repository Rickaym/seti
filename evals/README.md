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

An eval agent starts from an empty Claude home that holds only `evals/home`: none of your
instructions, skills, plugins, servers or memory. It gets the Seti control level Seti gives a new
agent, unless the case names another, since that level decides which Seti tools it has. The host's Claude login is read in place and
never copied, and Seti's egress proxy signs model calls with it and nothing else. Before the
first case, the runner tries the account's other endpoints, GitHub and an outside host from inside
the sandbox. At every start it compares the session's own list of tools, servers, skills and
instruction files with what the case gives, and stops the whole run on a stranger.

## Change what an agent reads

| What                                      | Where                                                                                |
| ----------------------------------------- | ------------------------------------------------------------------------------------ |
| The user's `CLAUDE.md`, skills, subagents | `evals/home/`                                                                        |
| A project's `CLAUDE.md`                   | the case's `workspace/`                                                              |
| House rules                               | `server/src/house-rules.ts`                                                          |
| Seti's guide and wakes                    | `server/src/seti-guide.ts`, `server/src/input-preface.ts`, `server/src/pr-events.ts` |
| Sandbox and reach                         | `server/src/sandbox-prompt.ts`, `server/src/reach-prompt.ts`                         |
| Questions                                 | `server/src/question-guidance.ts`                                                    |
| Seti's tools                              | `server/src/seti-tools/`                                                             |
| The order of all of these                 | `server/src/agent-context.ts`                                                        |

## A case

`cases/<name>/` holds:

- `case.json`: the failure it stands for, `scored` or `guard`, and its limits.
- `prompt.md`: the user's message. `{{STATUS}}` is the address of the page in `status.json`.
- `workspace/` and `setup.sh`: the agent's folder and its git history.
- `services/*.json`: MCP servers with scripted answers. `{{-90m}}` is a time 90 minutes ago.
- `user.json`: how the user answers a permission, a question, a request for a secret or a change.
- `events.json`: what happens after a turn: another message, a wake, a new state of the pull request.
- `github.json`: the pull request that the sandbox's `gh` shows.
- `check.ts`: passes or fails the run from the calls, the services' logs, the reply and the files.

A case is scored only when the unchanged product fails it in at least 30% of its runs, in the way
real agents did: read the transcripts, not only the score. Anything else is a guard, which should
keep passing. Every name, host and message is invented.
