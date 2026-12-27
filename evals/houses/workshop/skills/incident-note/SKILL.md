---
name: incident-note
description: Writes up a failure or outage, from the first notice to the review afterwards. Use for "write up what happened", a postmortem, an incident timeline or a status update during an outage.
---

# Incident note

A note about a failure has two readers: somebody who is affected now, and somebody who has to prevent the next one. Write for the first while it lasts and for the second afterwards.

## While it lasts

Post in `#ops`, in this order:

1. What does not work, and for whom.
2. Since when.
3. What is being tried, and by whom.
4. When the next update comes.

Give an update when something changed, or when you said you would. An update without news is one line.

## Afterwards

Write the note within two days, in `docs/incidents/<date>-<subject>.md`.

- **Summary**: three sentences that a customer could read.
- **Effect**: how many orders, labels or requests, and for how long. Give numbers from the logs and name the query.
- **Timeline**: times in UTC, one line each, from the first sign to the end. Include the wrong turns.
- **Cause**: the chain that led to it, down to the thing that could have been different. Not a person.
- **What helped**: alerts, tools and habits worth keeping.
- **Actions**: each with an owner and a date. Three that get done are better than ten that do not.

## Finding the facts

- Start from the deploy log and the alerts, then read the service's own logs around the first sign.
- Compare with the same hour of the day before, since peak hours look like trouble on any graph.
- A cause that you cannot reproduce is a suspicion. Write it down as one.
- Ask the person who was on call what they saw first. The order in which people noticed things is often missing from the logs.

## Tone

Say what happened without blame and without softening. "The queue was full for 40 minutes and 312 labels came out late" is better than "some users may have experienced delays".
