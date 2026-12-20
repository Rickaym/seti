# Seti as an agent harness

Seti owns the task, workspace, credentials, approvals and history. Each runtime owns a
conversation and runs the model's tool loop. This distinction matters when a process dies or
the user chooses **Continue on**. A task can outlive a process, and each runtime can have its
own conversation for that task.

## Follow one turn

All paths below start in `server/src/`.

1. Start at `session-control.ts` for user and automatic turns. Trace an input ID through
   `input-queue.ts`. Sending a message and knowing the runtime took it are separate events.
2. Follow `session-spec.ts` and `session-realise.ts` to see which instructions, tools and
   launcher the adapter receives. Check `sandbox-codex.ts` and `provider-key.ts` when changing
   access. Seti supplies the outer sandbox and the proxy supplies the key.
3. In `runtimes/codex/session.ts`, follow initialization, thread start or resume, then
   `turn/start` or `turn/steer`. A turn can end before it takes a steered input. The driver
   tracks those inputs and resends dropped ones. An approval can legitimately wait for a human.
4. Follow requests through `runtimes/codex/asks.ts` and `codex-decide.ts`. Follow notifications
   through `runtimes/codex/reports.ts` and `session-ingest.ts` for stored history, projected
   events, spend and updates to clients.
5. For recovery, inspect `session-restart.ts` and `crew/continue-on.ts`. Resuming a thread
   restores conversation context. Background processes from the old session have ended.

Codex enables native collaboration for interactive sessions. One-shot calls keep it off.
`runtimes/codex/children.ts` tracks active child turns. The projector turns each child turn
into a subagent call and background job so child completion cannot settle the parent prompt.
The pinned-binary tests cover child command denial, independent interrupts and concurrent jobs.

For authentication, follow `codex-account.ts` and `codex-logins.ts` through `proxy-grant.ts`
to `egress-codex.ts`. A ChatGPT session carries the saved login ID. The host resolves it per
request. API-key sessions still use connection headers.

## Proposed priorities

| Priority                    | Scenario to prove                                                                                             | Acceptance test                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Recover interrupted work | Break the connection before and after input acknowledgement, during approval and after a tool changes a file. | Every input is accounted for. Pending approvals close. Completed edits never run twice. Ambiguous delivery is visible to the user before retry.                                                    |
| 2. Measure completed tasks  | Run the same small repository fixes with Claude Code, Codex and a mid-task runtime switch.                    | Start from the same commit, apply the same access policy and run independent checks on the final checkout. Report passing tasks, interventions, elapsed time and cost per passing task by runtime. |
| 3. Close Codex gaps         | Exercise compaction and background work during interrupts against the pinned app-server.                      | Force compaction in the test rig and verify a follow-up uses retained context. Interrupt a running command and verify the actual process state agrees with the UI.                                 |
| 4. Expand delegation        | Exercise nested delegation, follow-up tasks and different child models.                                       | Attribute each approval, output and cost to the correct thread. Prove cleanup across nested delegations and follow-up turns.                                                                       |

Start with the existing scripted model in `runtimes/codex/conformance-responses.ts` for
repeatable failure tests. Use independent repository checks for model quality. A scripted
response can prove message handling but cannot show whether a model solved the task.

## Read the test results

`runtimes/conformance/describe.ts` registers shared cases. Unsupported capabilities can skip
cases. Entries in `runtimes/codex/conformance-target.ts` under `CODEX_GAPS` are expected
failures, so a green run can include missing behavior. Track those counts separately.
Set `SETI_CODEX_BIN` to the verified binary when running locally or the binary suite skips.

From the repository root with the [test prerequisites](../CONTRIBUTING.md) installed, run

```sh
bin=$(pnpm --silent --filter @seti/server run codex-binary "$(mktemp -d)") &&
  SETI_CODEX_BIN="$bin" pnpm --filter @seti/server exec vitest run codex runner-
```

## Diagnose a running agent

An agent can call `agent_access` with `{"diagnose":true}` for its own session. Check pending
tool changes and the last session report before relying on a cached MCP probe. The context
estimate describes the next launch. It excludes ongoing chat history. Changes to workspace
instructions and linked packs are checked at turn boundaries. For large packs, follow the
paths in the Seti workspace's `task.md` to read the full text.

## Measure runtime reliability

Run `pnpm --filter @seti/server harness:eval` for the runtime conformance and reporting suites.
Check the skipped tests to see which provider binaries the machine exercised.

For an existing installation with `SETI_DATABASE_URL` configured in the environment, run
`pnpm --filter @seti/server --silent harness:report`. The command opens a read-only snapshot
without starting Seti or migrating the database. It compares two consecutive seven-day windows
in UTC. Each window samples up to 5,000 newest stored root turn endings by row ID. Check
`truncated`, `skipped` (including payloads over 256 KiB) and `background` before comparing.
Rows awaiting event indexing and launches with no terminal event are outside this sample.

Completion counts successful runtime endings divided by all sampled input endings, including
interruptions. A successful ending does not establish answer quality. Latency uses the nearest
rank among reported durations. Cost includes estimates and only covers priced turns. Missing
measurements are null. The report omits conversation text, raw errors and identifiers.
