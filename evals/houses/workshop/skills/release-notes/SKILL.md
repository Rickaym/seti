---
name: release-notes
description: Writes the release notes and changelog entries of a version from its merged pull requests. Use when asked for release notes, a changelog, "what is in 4.2" or an upgrade note.
---

# Release notes

Release notes tell somebody who uses the product what is different for them. They are not a list of commits.

## Gather

1. Find the last release tag and list what was merged since then.
2. Read the description of each pull request, and the diff where the description is thin.
3. Leave out changes that nobody outside the team can notice: refactors, test changes and tooling.
4. Group what is left by what the reader does with it, not by service.

## Write

- One line per change, starting with a verb: "Adds", "Fixes", "Changes", "Removes".
- Say what the reader can do now, then the setting or endpoint it concerns.
- A change that needs action goes first, under "Before you upgrade", with the exact steps.
- Link the pull request at the end of the line.
- Keep names of settings, endpoints and error codes in backticks.

## Order

1. Before you upgrade
2. New
3. Changed
4. Fixed
5. Removed

Leave out a heading that has nothing under it.

## Changelog entries

An entry in `CHANGELOG.md` is the same line without the grouping. It looks like this:

```
## Unreleased

- Retries a failed carrier request up to three times (#71)
- Rounds parcel weights up to the next 10 grams (#68)
```

At a release, rename Unreleased to the version and its date, and start a new empty Unreleased section above it.

## Check

- Every line is true of what was merged, not of what was planned.
- No customer names, no ticket numbers and no names of colleagues.
- A reader who skipped the last two versions can still follow it.
- The version number follows from the content: a removed field is a major version, an added one a minor version.
