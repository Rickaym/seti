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
- requests: away has two modes, Hold and Flow (#506)

### Fixes

- pad: tabs live in the pad's one header row (#568)
- prs: read a line's pushes with the shared command reader (#561)
- sandbox: building an agent's mounts no longer blocks the server (#565)
- prs: read PR targets with the shell splitter, so gh in echo text names no PR (#559)
- ea: use neutral examples in the EA's prompt and tool texts (#564)
- audit: mark gh api writes, forks, transfers and locks as outward calls (#558)
- permissions: the command guard reads wrappers, stand-ins and kills by lookup (#548)
- weather: ask no one for the weather on a new install until the user turns it on (#538)
- slack: a message's line breaks reach Slack as the request showed them (#557)
- chat: your message steps step aside while a request card is under them (#547)
- permissions: the command guard reads quotes (#546)
- settings: the Away message row keeps its label on one line (#537)
- neutral: name fixture people and example agents neutrally (#532)
- egress: a merge the user allowed is not asked about again (#530)
- dreams: a dream's file scan runs off the server's main thread (#529)
- egress: writes to GitHub follow the user's rules, with no built-in allowlist (#528)
- ci: a dispatched run scans only the commits its branch adds for secrets (#526)
- install: shipped service units are neutral templates (#527)
- egress: ordinary GitHub writes pass, a merge asks in plain words (#523)
- tests: server tests pass on main again (#522)
- egress: a left-out local MCP server signs no requests, and answers say what the proxy set (#515)
- permissions: a very long command can no longer stall or crash the server (#517)
