# Model proof

Seti offers a model for new agents only once a run against the provider's own API has passed each
feature below through Seti (RT-16 in [the protocol](protocol.md#35-runtime)). The results live in
`shared/src/runtimes/proof.json`, one row per runtime, model and feature, and every list, picker,
default and start check reads them through one function. A runtime with no proven model starts no
agent, and its card in Settings, Runtimes names each model that failed a check, with the failed
checks under Details; where every model fails only the same one check, the card names that check. Rows for a
model the runtime no longer lists are ignored. An agent already on a model that is no longer
offered keeps running on it. CI proves each runtime only against scripted models; this proof
needs real sign-ins, so it runs by hand with `pnpm prove` and never in CI.

## Features

Each feature is driven through Seti's own HTTP API as the user drives it, with a one-line prompt,
and checked from Seti's state, transcript and audit log. "Not applicable" appears only where the
protocol says a runtime lacks the feature, and for `continue_on` while one runtime is set up.

| Feature       | What the run does and checks                                                                                                                                 | Claude Code      | Codex                           | Gemini                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | ------------------------------- | ----------------------------- |
| `chat`        | A plain turn, then a follow-up that needs the first turn's word, in the same session (RT-2)                                                                  | yes              | yes                             | yes                           |
| `edit`        | The agent creates a file with a given word in its own folder                                                                                                 | yes              | yes                             | yes                           |
| `allow`       | An Ask rule holds a `touch`, the request appears, the user allows it, the agent carries on (PERM-1, PERM-5)                                                  | yes              | yes                             | yes                           |
| `deny`        | The same request denied; the turn ends and the agent says it was not run (PERM-5)                                                                            | yes, with a note | yes, without a note (PERM-2)    | yes, without a note (PERM-2)  |
| `no_ask`      | A call runs with no request: Bypass on a runtime that takes it (PERM-10), else the read-only calls the runtime runs unasked; the sandbox limits both (RT-16) | Bypass           | read-only list (PERM-2, PERM-4) | Gemini CLI's own list (RT-16) |
| `question`    | The agent asks with two options through Seti's `ask_question` (LVL-8), the user answers, the agent repeats the answer                                        | yes              | yes                             | yes                           |
| `seti_tool`   | The agent reads its own title with Seti's `get_task` tool, decided by the control plane (PERM-18)                                                            | yes              | yes                             | yes                           |
| `connection`  | A header connection with a random test value on a public echo service: the service sees it, the agent's commands and sandbox never do (section 8)            | yes              | yes                             | yes                           |
| `stop_resume` | A stop while an Ask rule holds the agent's call ends the turn; the next message resumes the same session (RT-2, RT-6)                                        | yes              | yes                             | yes                           |
| `update`      | A team message to the agent while it works reaches it as an update (section 5)                                                                               | yes              | yes                             | yes                           |
| `restart`     | A restart of the agent's session: the next turn carries on the conversation on the model it started with (RT-10)                                             | yes              | yes                             | yes                           |
| `continue_on` | An agent on another runtime continues on this model with Continue on and answers from its brief (RT-15)                                                      | yes              | yes                             | yes                           |
| `usage`       | The turns' tokens and cost are recorded on the agent                                                                                                         | yes              | yes                             | yes                           |

`continue_on` needs a second runtime that can start an agent; with only one set up, the row reads
not applicable and does not keep the model from being offered. Seti offers no model change within
one runtime (RT-15 refuses a move to the agent's own runtime), so `restart` checks what it does
promise there: a restarted session keeps the agent's conversation and model.

`question` passes only through Seti's own tool, never a runtime's own question tool, since Seti
turns those off and relies on none of them: a model that asks in prose or with another tool fails.

`connection` uses `postman-echo.com` because the egress proxy adds a connection's value on HTTPS
port 443 only, which a local test server cannot take without root. The value is random and
harmless, and the agent checks its own copy only by digest.

A skip, such as a reached budget or a missing key, never replaces a pass recorded on the same
runtime version.

## Running it

`pnpm prove [--runtime claude|codex|gemini] [--model <ids>] [--feature <ids>] [--budget <usd>]
[--key-from-credential <name>:<path>] [--key-env-file <path>]` (comma-separated models and
features) starts a private Seti with its own port, data folder and database, with the real runtime
programs. Its folder sits under `SETI_PROVE_ROOT` (default the system temporary folder), which must
be short: an agent's proxy socket path below it has to fit in 107 characters. At the end the run
drops the database, removes the folder through Seti's own guarded removal, and prints that it is
gone and how many key-shaped strings the private Seti's log held.

Claude Code uses the host's Claude Code login. Codex and Gemini need a key, which the private Seti
reads from a file itself and stores as the runtime's connection in its own database; the runner
passes only the path, and nothing prints, logs or copies the value:

- `--key-from-credential openai-api-key:~/.seti/credentials/openai-api-key` takes the key Seti's
  service already loads as a credential (`gemini-api-key:<path>` for Gemini).
- `--key-env-file ~/.config/seti-prove.env` takes `OPENAI_API_KEY=` and `GEMINI_API_KEY=` lines
  from a file only its owner can read (mode 600).

A run handed a key never keeps its folder. As a fallback, `--root <dir> --port <n> --wait-key`
keeps a private Seti and waits while you sign in with the token in `<dir>/credentials/local-token-user`
and add the key in Settings, Connections; later runs with the same `--root` reuse it.

Each feature has a short timeout and stops an agent that makes more than eight tool calls in one
turn; a model that loops, or that the key cannot use, has its remaining features skipped with the
reason. One model runs at a time, and the run stops once the agents' reported cost passes the
budget (default 5 USD) or the provider reports a usage limit. Each row records pass, fail, skip or
not applicable with the reason, the date and the runtime's version.

The private Seti offers every model it knows, proven or not, since its run is what proves one.
Only a development or test server takes that, and only from `pnpm prove`.

### A custom endpoint

`pnpm prove --endpoint-env-file <path> [--context-k <n>] [--feature <ids>]` runs the features
against a custom endpoint (RT-17) through Codex and records nothing: custom models are never
offered by the proof. The file holds `LLM_BASE_URL=`, `LLM_MODEL=` and `LLM_API_KEY=` lines and
must be readable by its owner only; the private Seti reads it itself and adds it as the endpoint
`proof` with the window given (32k tokens unless set). The run gives the private Seti a Claude
home of its own, so none of your instructions, skills or MCP servers reaches the model; it holds
a CLAUDE.md of a typical user's size and one MCP server on by default whose tools would fill a
64k window alone. It adds three checks: a first turn with that overhead, which must answer and
prints the tokens of its request; a long reply; and output past the window followed by
recalling an earlier word. The table
prints at the end with the file's host and key masked.

## Scenarios

A scenario proves a flow across runtimes rather than one model, so its result never decides which
models Seti offers. `pnpm prove --runtime <a>,<b> --scenario workers --pair <a>:<model>,<b>:<model>`
runs `workers` each way: a lead at Seti control Self starts a worker on the other side with a
tiny task and waits for it in the call, waits on the worker's next turn with `await_agent`, sends
it a direct message, and archives it when the user asks. Each run is recorded in
`shared/src/runtimes/proof-scenarios.json` with its outcome, reason and cost.

## Tests

The unit tests and the end-to-end suite run scripted runtimes, so they read a proof file of their
own in place of the tracked one, through `SETI_PROOF_FILE`, which only a development or test server
reads. Each suite's default file proves every model its scripted runtimes stand in for; a spec that
needs a model left unproven starts its server with a file of its own
(`e2e/tests/support/proven-models.ts`).

## Compare file repairs and handoffs

Use the private proof instance with two configured providers and explicit model IDs.
This sends real model requests. The existing proof budget is checked between attempts,
so the final attempt can take the total over the limit.

```sh
pnpm prove --scenario repair --pair "claude:$CLAUDE_MODEL,codex:$CODEX_MODEL" --budget 2
```

The same JSON fixture is created in four fresh workspaces. Each runtime repairs a retry
schedule, then either stays on the task or hands it to the other runtime to apply a remembered
release change. Seti checks the full saved configuration after each step without running any
generated code. An unchanged file fails even if the agent reports success.

The JSON output gives the route, last stage, elapsed time, permission request count and
reported cost in USD when all three turns supplied pricing. Skips and failures set a nonzero
exit status. This small test measures a specific editing and continuity task. It does not
change which models Seti offers.
