# Changelog

Seti follows [semantic versioning](https://semver.org). Each release lists its features, fixes and
speed-ups, names the mod API version it carries, and starts with upgrade notes when a change asks
something of whoever upgrades. Before 1.0, a breaking change raises the minor version. Settings,
About shows the version you run and what each change brought.

## 0.1.0 - 2026-12-08

Mod API 1.39.0.

The first versioned release of Seti. It lists what landed since versioning began.

### Features

- pad: several pads as tabs (#567)
- sandbox: allow a host pattern, and edit a host request before allowing it (#531)
- egress: destructive GitHub changes ask first (#525)
- install: install and upgrade from verified release archives with a seti command (#520)
- release: installable release archives, built and tested on every PR (#516)
- requests: Away has two modes, Hold and Flow (#506)

### Fixes

- pad: tabs live in the pad's one header row (#568)
- prs: a push inside a heredoc or to a branch with a space no longer confuses which PR an agent pushed to (#561)
- sandbox: building an agent's mounts no longer blocks the server (#565)
- prs: a gh command quoted inside echo text no longer counts as naming a PR (#559)
- audit: gh api writes, forks, transfers and locks are recorded as outward calls (#558)
- permissions: the command guard sees the commands it refuses behind more wrappers and stand-ins (#548)
- weather: a new install fetches no weather until the user turns it on (#538)
- slack: a message's line breaks reach Slack as the request showed them (#557)
- chat: your messages step aside while a request card is under them (#547)
- permissions: the command guard reads quotes (#546)
- settings: the Away message row keeps its label on one line (#537)
- egress: a merge the user allowed is not asked about again (#530)
- dreams: a dream's file scan runs off the server's main thread (#529)
- egress: writes to GitHub follow the user's rules, with no built-in allowlist (#528)
- install: the shipped service units are neutral templates the installer fills in (#527)
- egress: ordinary GitHub writes pass, a merge asks in plain words (#523)
- egress: a left-out local MCP server signs no requests, and answers say what the proxy set (#515)
- permissions: a very long command can no longer stall or crash the server (#517)
