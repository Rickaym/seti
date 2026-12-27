---
name: change-review
description: Reviews a diff or pull request for mistakes, risk and missing tests. Use for "review this", "look at PR 12", "is this safe to merge" or a second opinion on a change.
---

# Reviewing a change

The review answers one question: what goes wrong if this is merged as it is?

## Read

1. The description, to know what the change is for.
2. The tests, to know what the author thinks can go wrong.
3. The diff, file by file, with the code around it open.
4. The callers of everything whose behaviour changed.

## Look for

- **Wrong results**: edges, empty lists, zero, negative weights, two requests at once, a retry of something that already happened.
- **Data**: a migration that locks a large table, a field that old rows do not have, a rollback that loses rows.
- **Reach**: who else calls this, and whether an older client can still use it.
- **Failure**: what the user sees when the carrier, the database or the queue does not answer.
- **Secrets and customer data**: in logs, error texts and test files.
- **Tests**: whether they would fail without the change. Try it for the one that matters most.

Style is for the linter. Mention it only when it hides a mistake.

## Report

Order the findings by what they cost, not by file. Each one has:

- the file and line,
- what happens, with the input that makes it happen,
- what you would do instead, in a sentence or a few lines of code.

Say which findings block the merge. If there are none, say that the change can be merged and stop there. A review that found nothing is a good result and needs no list of small remarks to prove that you read it.

## Checking your findings

Before you report a mistake, try to show it: run the test, call the function with the input, or follow the value through the code to the end. A finding that turns out to be wrong costs the author more than one you leave out. If you could not check it, ask it as a question.
