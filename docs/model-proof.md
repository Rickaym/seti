# Model proof

A model Seti offers reads "(unproven)" in every list until a run against the provider's own API has
passed each feature below through Seti (RT-16 in [the protocol](protocol.md#35-runtime)). The
results live in `shared/src/runtimes/proof.json`, one row per runtime, model and feature, and the
mark is computed from that file. CI proves each runtime only against scripted models; this proof
needs real sign-ins, so it runs by hand with `pnpm prove` and never in CI.

## Features

Each feature is driven through Seti's own HTTP API as the user drives it, with a one-line prompt,
and checked from Seti's state, transcript and audit log. "Not applicable" appears only where the
protocol says a runtime lacks the feature, and for `continue_on` while one runtime is set up.

| Feature       | What the run does and checks                                                                                                                                 | Claude Code      | Codex                           | Gemini                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ------------------------------- | ----------------------------- |
| `chat`        | A plain turn, then a follow-up that needs the first turn's word, in the same session (RT-2)                                                                  | yes              | yes                             | yes                           |
| `edit`        | The agent creates a file with a given word in its own folder                                                                                                 | yes              | yes                             | yes                           |
| `allow`       | An Ask rule holds `echo`, the request appears, the user allows it, the output comes back (PERM-1, PERM-5)                                                    | yes              | yes                             | yes                           |
| `deny`        | The same request denied; the turn ends and the agent says it was not run (PERM-5)                                                                            | yes, with a note | yes, without a note (PERM-2)    | yes, without a note (PERM-2)  |
| `no_ask`      | A call runs with no request: Bypass on a runtime that takes it (PERM-10), else the read-only calls the runtime runs unasked; the sandbox limits both (RT-16) | Bypass           | read-only list (PERM-2, PERM-4) | Gemini CLI's own list (RT-16) |
| `question`    | The agent asks with two options, the user answers, the agent repeats the answer                                                                              | yes              | yes                             | yes                           |
| `seti_tool`   | The agent reads its own title with Seti's `get_task` tool, decided by the control plane (PERM-18)                                                            | yes              | yes                             | yes                           |
| `connection`  | A header connection with a random test value on a public echo service: the service sees it, the agent's commands and sandbox never do (section 8)            | yes              | yes                             | yes                           |
| `stop_resume` | A stop during a long command ends the turn; the next message resumes the same session (RT-2, RT-6)                                                           | yes              | yes                             | yes                           |
| `update`      | A team message to the agent while it works reaches it as an update (section 5)                                                                               | yes              | yes                             | yes                           |
| `restart`     | A restart of the agent's session: the next turn carries on the conversation on the model it started with (RT-10)                                             | yes              | yes                             | yes                           |
| `continue_on` | An agent on another runtime continues on this model with Continue on and answers from its brief (RT-15)                                                      | yes              | yes                             | yes                           |
| `usage`       | The turns' tokens and cost are recorded on the agent                                                                                                         | yes              | yes                             | yes                           |

`continue_on` needs a second runtime that can start an agent; with only one set up, the row reads
not applicable and does not hold the mark. Seti offers no model change within one runtime (RT-15
refuses a move to the agent's own runtime), so `restart` checks what it does promise there: a
restarted session keeps the agent's conversation and model.

`connection` uses `postman-echo.com` because the egress proxy adds a connection's value on HTTPS
port 443 only, which a local test server cannot take without root. The value is random and
harmless, and the agent checks its own copy only by digest.

A skip, such as a reached budget or a missing key, never replaces a pass recorded on the same
runtime version.

## Running it

`pnpm prove [--runtime claude|codex|gemini] [--model <id>] [--feature <id>] [--budget <usd>]
[--root <dir>] [--port <n>] [--keep] [--wait-key]` (comma-separated models and features) starts a private Seti with its own port, data
folder and database (under `SETI_PROVE_ROOT`, default the system temporary folder), with the real
runtime programs, and removes it at the end unless `--root` names a folder to keep. Claude Code
uses the host's Claude Code login. Codex and Gemini need a key connection in the private Seti,
which only you add:

1. `pnpm prove --runtime gemini --root ~/seti-prove --port 3107 --wait-key`
2. Open `http://127.0.0.1:3107` (through `ssh -L 3107:127.0.0.1:3107` from another machine), sign
   in with the token in `~/seti-prove/credentials/local-token-user`, and add the key in Settings,
   Connections, in the default credential, as in [setup](setup.md#gemini-agents) or
   [Codex](setup.md#codex-agents). The run goes on once the runtime reads Ready.
3. Later runs with the same `--root` reuse that connection.

Each feature has a short timeout and stops an agent that makes more than eight tool calls in one
turn. One model runs at a time, and the run stops once the agents' reported cost passes the budget
(default 5 USD). Each row records pass, fail or skip with the reason, the date and the runtime's
version.
