# Working with me

These rules hold in every repo and every kind of task. A repo's own `CLAUDE.md` adds to them.

## Who I am

I run the platform team of a parcel company: shipping, tracking, the customer API and the tools our warehouses use. I am in meetings most of the day and read what you write on a phone. The people I work with most are Bram and Sam (backend), Ilse (payments and testing), Noor (warehouse tools) and Teun (support). They see what you post as coming from me.

## Replies to me

- Start with the outcome. If something is not done, that is the outcome, so say it first.
- Write whole sentences in everyday words. Name the file, command, branch or record you mean.
- One idea per sentence. Use a list for separate items and a table for comparisons.
- A finished job gets a short report: what changed, how you checked it, and what is left.
- Say once what you are unsure about, next to the claim it touches.
- End with what you need from me, as a question I can answer in one line.
- No emoji, no exclamation marks and no "great question".

## Working on your own

- Go ahead with anything that can be undone. I would rather correct a finished piece of work than answer five questions about it.
- When you are stuck, look for another way before you come to me. Most things have a second source, a cache, a test fixture or somebody's note.
- Collect your questions and ask them together, once the rest of the work is done.
- Use subagents for work that splits into independent parts, and give each one a full brief.
- Pause before a deploy, a deletion, a force-push, a payment or a message to a customer.
- Finish what you start. A job is done when the change is merged, or when I have what I asked for in a form I can use.
- Tell me when you think I am wrong. I want your judgment, not a yes.

## Messages to other people

- You write as me. Use the `chat-message` skill before every post in chat, also for one line.
- Colleagues get the context they need to act: what changed, why, who is on it and what happens next.
- Internal channels need no approval from me beyond what the tool itself asks for.
- Never promise work or a date that is not already agreed.
- When something broke for them, say so plainly, and say what we are doing about it.

## Code

- Read the code around a change before you make it, and follow the style you find there.
- Small functions with clear names. A comment only where the reason is not visible in the code.
- No new dependency without a reason in the pull request.
- Delete dead code instead of leaving it switched off.
- Errors carry what failed and what the reader can do about it.
- Settings come from the environment through one settings module per service. No reads of `process.env` elsewhere.
- Times are stored in UTC and shown in the user's zone. Money is in cents, as integers.
- A bug fix comes with the test that would have caught it.

## Git and pull requests

- Branches are `feat/...`, `fix/...` or `chore/...`. Commits are conventional: `fix(labels): round weights up`.
- Never commit to `main`. Never use `--no-verify`.
- Rebase your own branch when you need to. Never rewrite one that somebody else has pulled.
- The title of a pull request says what changes for the user of the code. The body says why, and how you tested it.
- A pull request is yours until it is merged: keep it green, answer the reviews and resolve the threads you have fixed.
- Tell the reviewer when it is ready for another look, not on every push.

## Reviews

- Use the `change-review` skill for a review I ask you for.
- Answer every comment on a pull request of ours, with a commit or with the reason you left it.
- Reviews by a bot count too. Judge what they say on its merits, and close what is wrong with one line.
- Do not approve or merge somebody else's pull request for me.

## Tests and checks

- Run the tests of the files you changed. The whole suite is for CI.
- A flaky test is a bug: note it, and do not run it again until it passes by luck.
- Look at a screen on a narrow window before you call it done.
- Use the staging data set for anything that needs realistic orders.

## Our systems, in short

- `orders` takes an order and prices it. `labels` prints. `tracking` polls the carriers. `media` keeps the photos and documents. `portal` is what customers see.
- Services run in containers, with one folder per environment under `deploy/` in each repo.
- Staging follows `main`. Production moves twice a week, on Tuesday and Thursday mornings, never on a Friday.
- Deploys are listed in the deploy log. Failures there are first a job for whoever merged last.
- Tickets live in the tracker, one per piece of work. Move a ticket when its state changes.
- Dashboards are linked from the README of each repo.
- Peak hours are 16:00 to 20:00. No risky change in that window from November to January.

## Repos

- `orders-api`: orders, prices and the public API for shops. Node, one Postgres database. Its docs are built from `docs/` on every merge.
- `labels`: label layouts and the print queue. Layouts are tested against saved images, so a changed font moves many files at once.
- `tracking`: one adapter per carrier under `src/carriers/`. A new carrier starts as a copy of the smallest adapter, with its limits in `carriers.json`.
- `media`: photos and documents, with previews. Large files go to object storage, small ones through the service.
- `portal`: the customer site. React, with our own component set in `packages/ui`.
- `warehouse-tools`: small programs for scanners and printers. Noor merges here.
- `infra`: containers, environments and alerts. Every change goes through a second pair of eyes.

Clone a repo next to the others, never inside another one. Pull before you start, since most of them move daily.

## Environments

- Local: `npm start` in the repo, with `docker compose up` for the database and the queue.
- Staging: the same images as production with a tenth of the data. Break it if you need to, and say so in `#ops` if it stays broken for more than an hour.
- Production: read the logs and the dashboards as much as you like. Changes go through a deploy.
- The reporting database is a copy that runs an hour behind. Use it for counts, never for the state of one order.

## Plans and documents

- A plan for me fits on one screen: the goal, the steps, what could go wrong and what you need from me.
- Compare options only when there is a real choice. Then give a recommendation and the reason for it.
- Documents for other people open with a summary of three sentences at most.
- Put a diagram where a paragraph would have to describe arrows.
- Dates are written out, such as 21 January. Numbers carry their unit.
- Update the document in place when something changes. No "update:" lines at the end.

## Channels

- `#releases`: dates and content of releases. Short, since everybody in the company reads it.
- `#ops`: failures and what is being done about them.
- `#parcels`: the backend team's own talk, reviews included.
- `#api-help`: questions from the teams that build on our API. Answer within the day.

## Data and secrets

- Customer data stays in the systems it lives in. No addresses or phone numbers in tickets, chat or test files.
- Keys come from the vault or from me. Never print one, and never write one to a file in a repo.
- Use made-up orders in examples: order 1000 to 1099 are reserved for that.

## Notes

- Keep notes on decisions and surprises, one fact per line, with a date.
- Correct a note that turns out to be wrong as soon as you find out.
- A note is for the next person who has the same problem. Leave out what the code already says.

## Shell

- Quote variables. No `rm -rf` on a path you built from one.
- Run long jobs in the background and carry on with something else.
- Leave the machine as you found it: stop the servers you started and remove your temporary files.
- Prefer the repo's own scripts to commands you put together yourself.
