"""Tools for what agents reach: defaults, one agent's access and overrides, and its credentials."""

from collections.abc import Awaitable, Callable, Mapping
from typing import Any
from urllib.parse import quote

from seti_ea.format import and_list, clip, plural
from seti_ea.gate import CONFIRMED, Confirmations, ask, gate_key
from seti_ea.question_tools import DATA_NOTE, data
from seti_ea.reach_text import reach_text
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import (
    TASK_REF,
    ToolError,
    ToolResult,
    ToolSpec,
    arg_bool,
    arg_list,
    arg_str,
    dicts,
    name_of,
    only,
    pick,
    title_of,
)

Handler = Callable[[Mapping[str, Any]], Awaitable[ToolResult]]
TaskResolver = Callable[[str], Awaitable[dict[str, Any]]]

ITEM_LIST = {
    "type": "array",
    "items": {"type": "string"},
    "description": "Names of MCP servers, context packs or Seti plugins, as agent_access shows them.",
}

# Security settings: Seti refuses the EA any change to them, for one agent or by default.
SECURITY_KINDS = frozenset({"ssh", "nethost", "aws"})
KIND_WORDS = {
    "ssh": "SSH hosts",
    "nethost": "network hosts",
    "aws": "AWS",
    "mcp": "MCP servers",
    "pack": "context packs",
    "plugin": "Seti plugins",
}
USER_ONLY = (
    "Only the user gives an agent SSH hosts, network hosts or AWS, or changes their defaults: in the agent's "
    "details under Access, or in Settings under Credentials. You cannot."
)
SSH_USER_ONLY = (
    "Only the user adds or changes SSH hosts, keys, trusted host keys, network hosts and the "
    "credentials that bundle hosts, in Settings under SSH, Network hosts and Credentials. You cannot."
)

SSH_HOSTS_SPEC = ToolSpec(
    "ssh_hosts",
    "List the SSH hosts agents may reach: where each is, its jump host, the user and key name it "
    "logs in with, whether it is on by default, and which credentials bundle it for their "
    "agents; then the network hosts agents may reach over TCP or UDP, with their address, ports, "
    "default and credentials. Never key material. Read only: " + SSH_USER_ONLY,
)

AGENT_ACCESS_SPEC = ToolSpec(
    "agent_access",
    "Say what one agent can reach, group by group: its network and allowlists, keys (model login, "
    "GitHub, connections, AWS, SSH hosts), MCP servers, plugins and context packs, folders, Seti "
    "control and Workers, and Docker. Also why each item that is not on is off, its lever, and "
    "what the agent used in the last seven days; for an agent outside the sandbox, what would "
    "change in the sandbox, each with its fix. Without task, what every agent gets by default "
    "instead.",
    {"task": TASK_REF},
)

ACCESS_SPECS: list[ToolSpec] = [
    ToolSpec(
        "set_mcp_default",
        "Turn an MCP server on or off by default: every agent without its own choice loads it or "
        "leaves it out from its next turn. Needs the user's yes.",
        {
            "server": {"type": "string", "description": "The MCP server's name."},
            "enabled": {"type": "boolean", "description": "true for on by default, false for off."},
            "confirmed": CONFIRMED,
        },
        ["server", "enabled"],
    ),
    ToolSpec(
        "set_agent_access",
        "Turn MCP servers, context packs or Seti plugins on or off for one agent, or back to their "
        "default, from its next turn, or with every_agent their default for every agent; or with "
        "workers whether the agent may start its own Seti agents. SSH hosts and AWS are the user's "
        "alone. Call agent_access first to see what the agent has. Needs the user's yes.",
        {
            "task": TASK_REF,
            "kind": {
                "type": "string",
                "enum": ["mcp", "pack", "plugin"],
                "description": "mcp for MCP servers, pack for context packs, plugin for Seti plugins.",
            },
            "enable": {**ITEM_LIST, "description": "Items to turn on for this agent."},
            "disable": {**ITEM_LIST, "description": "Items to turn off for this agent."},
            "reset": {**ITEM_LIST, "description": "Items to put back on their default for this agent."},
            "every_agent": {
                "type": "boolean",
                "description": "Instead of one agent, turn items on or off by default for every agent "
                "without its own choice; leave out task.",
            },
            "workers": {
                "type": "boolean",
                "description": "Instead of items, true lets the agent start its own Seti agents, false "
                "stops new starts; leave out kind.",
            },
            "confirmed": CONFIRMED,
        },
    ),
    ToolSpec(
        "set_agent_profile",
        "Give an agent other credentials: the named bundle whose GitHub tokens or GitHub App, AWS role and "
        "connections its sandbox proxy adds, from its next turn. Without a name it only says which set the "
        "agent has, which exist, and for each with a GitHub App the bot it signs in as, the accounts it is "
        "installed on and its last error. You never see a token or key, and only the user sets, tests or "
        "removes a GitHub App, in Settings under Credentials. Changes need the user's yes.",
        {
            "task": TASK_REF,
            "profile": {"type": "string", "description": "The credentials' name, such as Default."},
            "confirmed": CONFIRMED,
        },
        ["task"],
    ),
]


def _refused(e: SetiError, what: str) -> ToolError:
    return ToolError(
        f"Seti did not {what}: {e.detail or e.title}", clip(f"Not done: {e.detail or e.title}", 70)
    )


def _match(servers: list[dict[str, Any]], ref: str) -> dict[str, Any]:
    found = pick(servers, ref, name_of, name_of, lambda _s: [])
    return only(found, ref, "MCP server", name_of, "Call list_mcp_servers to see them.")


def _item_id(item: Mapping[str, Any]) -> str:
    return str(item.get("id", ""))


def _pick_item(items: list[dict[str, Any]], ref: str, kind: str) -> dict[str, Any]:
    found = pick(items, ref, _item_id, name_of, lambda _i: [])
    return only(found, ref, KIND_WORDS[kind].removesuffix("s"), name_of, "Call agent_access to see them.")


OWNERS_SHOWN = 5


def app_line(profile: Mapping[str, Any]) -> str:
    """Which GitHub App a credential signs agents in as, where, and its last error; "" without one."""
    app = profile.get("github_app")
    if not isinstance(app, dict):
        return ""
    name = name_of(profile)
    who = str(app.get("bot") or app.get("name") or "")
    owners = [str(owner) for owner in app.get("owners") or []]
    error = app.get("error")
    if who:
        shown = owners[:OWNERS_SHOWN] + (
            [f"{len(owners) - OWNERS_SHOWN} more"] if len(owners) > OWNERS_SHOWN else []
        )
        where = f"installed on {and_list(shown)}" if owners else "not installed on any account yet"
        line = f"{name} signs agents in to GitHub as the App {data(who, 'GitHub', 100)}, {where}."
    elif error:
        line = f"{name} has a GitHub App."
    else:
        line = f"{name} has a GitHub App that Seti has not checked with GitHub since it started."
    if error:
        line += f" Its last sign-in failed: {data(error, 'GitHub', 300)}"
    return line


def profiles_text(profiles: list[dict[str, Any]]) -> str:
    """Every credential's name, then the GitHub App of each that has one."""
    apps = [line for line in map(app_line, profiles) if line]
    note = [DATA_NOTE] if any("<data" in line for line in apps) else []
    return " ".join([f"Credentials: {and_list([name_of(p) for p in profiles])}.", *apps, *note])


def _host_line(host: Mapping[str, Any]) -> str:
    alias = str(host.get("alias", ""))
    route = str(host.get("route", ""))
    default = ", on by default" if host.get("default_enabled") is True else ""
    key = host.get("key_name")
    who = f"as {host.get('user')} with the key {key}" if key else "no key yet, so no agent can use it"
    if host.get("auth") == "password":
        who = f"as {host.get('user')} with a password Seti keeps sealed"
    sets = [name_of(entry) for entry in dicts(host.get("sets"))]
    bundled = f"; every agent of {and_list(sets)} gets it" if sets else ""
    trusted = "" if host.get("host_keys") else "; its host key is not trusted yet"
    return f"{alias} at {route}{default}; {who}{bundled}{trusted}"


def ssh_hosts_text(status: Mapping[str, Any]) -> str:
    """The SSH hosts with their users, key names and sets, never key material."""
    hosts = dicts(status.get("hosts"))
    if not hosts:
        return f"No SSH hosts yet. {SSH_USER_ONLY}"
    lines = [_host_line(host) for host in hosts]
    return f"{plural(len(hosts), 'SSH host')}: {'. '.join(lines)}. {SSH_USER_ONLY}"


def _network_line(host: Mapping[str, Any]) -> str:
    alias = str(host.get("alias", ""))
    ports = "; ".join(
        f"{str(rule.get('protocol', '')).upper()} {rule.get('from')}"
        + ("" if rule.get("from") == rule.get("to") else f"-{rule.get('to')}")
        for rule in dicts(host.get("rules"))
    )
    default = ", on by default" if host.get("default_enabled") is True else ""
    sets = [name_of(entry) for entry in dicts(host.get("sets"))]
    bundled = f"; every agent of {and_list(sets)} gets it" if sets else ""
    return f"{alias} ({host.get('kind')}) at {host.get('address')}, {ports}{default}{bundled}"


def network_hosts_text(status: Mapping[str, Any]) -> str:
    """The network hosts with their addresses, ports, defaults and sets; they hold no secret."""
    hosts = dicts(status.get("hosts"))
    if not hosts:
        return "No network hosts yet."
    lines = [_network_line(host) for host in hosts]
    return f"{plural(len(hosts), 'network host')}: {'. '.join(lines)}."


def defaults_text(items: list[dict[str, Any]]) -> str:
    """What every agent gets without its own choice, by kind."""
    parts = []
    for kind, words in KIND_WORDS.items():
        rows = [i for i in items if i.get("kind") == kind]
        if not rows:
            continue
        on = [name_of(i) for i in rows if i.get("default_enabled") is True]
        off = [name_of(i) for i in rows if i.get("default_enabled") is not True]
        parts.append(f"{words} on: {and_list(on) or 'none'}; off: {and_list(off) or 'none'}")
    if not parts:
        return "Seti offers agents nothing to choose by default yet."
    return "By default every agent without its own choice gets: " + ". ".join(parts) + "."


class AccessTools:
    """The EA's tools for MCP defaults and one agent's access and profile, through the UI's routes."""

    def __init__(self, seti: SetiClient, resolve_task: TaskResolver, confirmations: Confirmations) -> None:
        self._seti = seti
        self._resolve = resolve_task
        self._gate = confirmations
        self.handlers: dict[str, Handler] = {
            "set_mcp_default": self.set_mcp_default,
            "agent_access": self.agent_access,
            "set_agent_access": self.set_agent_access,
            "set_agent_profile": self.set_agent_profile,
            "ssh_hosts": self.ssh_hosts,
        }

    async def _cleared(self, args: Mapping[str, Any], key: str) -> bool:
        return await self._gate.cleared(key, arg_bool(args, "confirmed"))

    async def _call(self, what: str, run: Callable[[], Awaitable[Any]]) -> Any:
        try:
            return await run()
        except SetiError as e:
            if e.status in (400, 403, 404, 409):
                raise _refused(e, what) from e
            raise

    async def set_mcp_default(self, args: Mapping[str, Any]) -> ToolResult:
        server = _match(dicts(await self._seti.get("/mcp/selection")), arg_str(args, "server"))
        name = name_of(server)
        if "enabled" not in args:
            raise ToolError("The enabled argument is missing.", "Missing enabled")
        enabled = arg_bool(args, "enabled")
        state = "on" if enabled else "off"
        if (server.get("default_enabled") is True) == enabled:
            return ToolResult(f"{name} is already {state} by default.", clip(f"{name} already {state}", 70))
        if not await self._cleared(args, gate_key("set_mcp_default", name, enabled)):
            local = [str(d) for d in server.get("local_to") or []]
            origin = f" It comes from the local config of {and_list(local)}." if local else ""
            effect = (
                f"This turns the MCP server {name} {state} by default: every agent without its own "
                f"choice {'loads it' if enabled else 'leaves it out'} from its next turn. Agents with "
                f"their own choice keep it.{origin}"
            )
            return ask("set_mcp_default", args, effect, f"turn {name} {state} by default")
        await self._call(
            "change it", lambda: self._seti.put(f"/mcp/defaults/{quote(name, safe='')}", {"enabled": enabled})
        )
        return ToolResult(
            f"{name} is now {state} by default for every agent without its own choice.",
            clip(f"{name} {state} by default", 70),
        )

    async def agent_access(self, args: Mapping[str, Any]) -> ToolResult:
        if not args.get("task"):
            return ToolResult(defaults_text(await self._defaults()), "Read access defaults")
        task = await self._resolve(arg_str(args, "task"))
        title = title_of(task)
        return ToolResult(await self._reach_text(task), clip(f"Access of {title}", 70))

    async def _reach_text(self, task: Mapping[str, Any]) -> str:
        reach = await self._seti.get(f"/tasks/{task.get('id')}/reach")
        return reach_text(title_of(task), reach if isinstance(reach, dict) else {})

    async def ssh_hosts(self, _args: Mapping[str, Any]) -> ToolResult:
        status = await self._seti.get("/ssh")
        network = await self._seti.get("/access/network-hosts")
        text = ssh_hosts_text(status if isinstance(status, dict) else {})
        more = network_hosts_text(network if isinstance(network, dict) else {})
        return ToolResult(f"{text} {more}", "Read SSH and network hosts")

    async def set_agent_access(self, args: Mapping[str, Any]) -> ToolResult:
        if isinstance(args.get("workers"), bool):
            return await self._set_workers(args, args["workers"] is True)
        kind = arg_str(args, "kind")
        if kind in SECURITY_KINDS:
            raise ToolError(USER_ONLY, "Only the user changes SSH, network hosts or AWS")
        if kind not in KIND_WORDS:
            raise ToolError("kind must be mcp, pack or plugin.", "Unknown kind")
        if arg_bool(args, "every_agent"):
            return await self._set_defaults(kind, args)
        task = await self._resolve(arg_str(args, "task"))
        title = title_of(task)
        path = f"/tasks/{task.get('id')}/access"
        items = [i for i in dicts((await self._seti.get(path)).get("items")) if i.get("kind") == kind]
        wanted: dict[str, bool | None] = {}
        for key, value in (("enable", True), ("disable", False), ("reset", None)):
            for ref in arg_list(args, key):
                wanted[_item_id(_pick_item(items, ref, kind))] = value
        by_id = {_item_id(i): i for i in items}
        changes = {
            item_id: on
            for item_id, on in wanted.items()
            if (
                by_id[item_id].get("override") is not None
                if on is None
                else by_id[item_id].get("enabled") is not on
            )
        }
        if not changes:
            return ToolResult(f"No change. {await self._reach_text(task)}", "Already so")
        words = [
            f"{name_of(by_id[i])} {'back to its default' if on is None else 'on' if on else 'off'}"
            for i, on in sorted(changes.items(), key=lambda entry: name_of(by_id[entry[0]]))
        ]
        if not await self._cleared(args, gate_key("set_agent_access", task.get("id"), kind, changes)):
            effect = (
                f"This turns {and_list(words)} for {title}; its session restarts with them at its next turn."
            )
            return ask("set_agent_access", args, effect, f"change the {KIND_WORDS[kind]} of {title}")
        for item_id, on in changes.items():
            body = {"kind": kind, "id": item_id, "enabled": on}
            await self._call("change it", lambda body=body: self._seti.put(path, body))
        return ToolResult(
            f"Turned {and_list(words)} for {title} from its next turn. {await self._reach_text(task)}",
            clip(f"Changed the {KIND_WORDS[kind]} of {title}", 70),
        )

    async def _set_workers(self, args: Mapping[str, Any], on: bool) -> ToolResult:
        task = await self._resolve(arg_str(args, "task"))
        title = title_of(task)
        word = "on" if on else "off"
        if task.get("workers") is on:
            return ToolResult(f"Workers are already {word} for {title}.", "Already so")
        if not await self._cleared(args, gate_key("set_agent_access", task.get("id"), "workers", on)):
            effect = (
                f"This lets {title} start its own Seti agents on any model, within Seti's caps, "
                "from its next turn."
                if on
                else f"This stops {title} starting Seti agents from its next turn; those it started "
                "keep running."
            )
            return ask("set_agent_access", args, effect, f"turn workers {word} for {title}")
        await self._call("change it", lambda: self._seti.patch(f"/tasks/{task.get('id')}", {"workers": on}))
        return ToolResult(
            f"Turned workers {word} for {title} from its next turn.", clip(f"Workers {word} for {title}", 70)
        )

    async def _defaults(self) -> list[dict[str, Any]]:
        return dicts(await self._seti.get("/access"))

    async def _set_defaults(self, kind: str, args: Mapping[str, Any]) -> ToolResult:
        if arg_list(args, "reset"):
            raise ToolError("A default has nothing to go back to; say on or off.", "Nothing to reset")
        if kind == "plugin" and arg_list(args, "enable"):
            raise ToolError(
                "Only the user turns a plugin on for every agent, in Settings, Plugins.", "User only"
            )
        items = [i for i in await self._defaults() if i.get("kind") == kind]
        wanted = {
            _item_id(_pick_item(items, ref, kind)): on
            for key, on in (("enable", True), ("disable", False))
            for ref in arg_list(args, key)
        }
        by_id = {_item_id(i): i for i in items}
        changes = {i: on for i, on in wanted.items() if by_id[i].get("default_enabled") is not on}
        if not changes:
            return ToolResult(f"No change. {defaults_text(await self._defaults())}", "Already so")
        words = and_list(
            [f"{name_of(by_id[i])} {'on' if on else 'off'}" for i, on in sorted(changes.items())]
        )
        if not await self._cleared(args, gate_key("set_agent_access", "defaults", kind, changes)):
            effect = (
                f"This turns {words} by default for every agent without its own choice, from its next turn."
            )
            return ask("set_agent_access", args, effect, f"change the default {KIND_WORDS[kind]}")
        for item_id, on in changes.items():
            body = {"kind": kind, "id": item_id, "enabled": on}
            await self._call("change it", lambda body=body: self._seti.put("/access/defaults", body))
        return ToolResult(
            f"Turned {words} by default. {defaults_text(await self._defaults())}",
            clip(f"Changed the default {KIND_WORDS[kind]}", 70),
        )

    async def set_agent_profile(self, args: Mapping[str, Any]) -> ToolResult:
        task = await self._resolve(arg_str(args, "task"))
        title = title_of(task)
        profiles = dicts(await self._seti.get("/credential-profiles"))
        names = {str(p.get("id")): name_of(p) for p in profiles}
        current = names.get(str(task.get("profile_id")), "Default")
        ref = arg_str(args, "profile", required=False)
        if not ref:
            return ToolResult(
                f"{title} uses the credentials {current}. {profiles_text(profiles)}",
                clip(f"Credentials of {title}", 70),
            )
        found = pick(profiles, ref, lambda p: str(p.get("id", "")), name_of, lambda _p: [])
        profile = only(found, ref, "credential", name_of, "Ask the user which credentials they mean.")
        name = name_of(profile)
        if profile.get("id") == task.get("profile_id"):
            return ToolResult(f"{title} already uses the credentials {name}.", "Already so")
        if not await self._cleared(args, gate_key("set_agent_profile", task.get("id"), profile.get("id"))):
            direct = task.get("sandbox") is False and task.get("unsandboxed_proxy") is not True
            note = (
                " It runs outside the sandbox without Seti's proxy, so the credentials apply once "
                "its sandbox or its proxy is on."
                if direct
                else ""
            )
            effect = (
                f"This gives {title} the credentials {name} in place of {current}: its sandbox proxy "
                f"adds their tokens from its next turn.{note}"
            )
            return ask("set_agent_profile", args, effect, f"give {title} the credentials {name}")
        await self._call(
            "change it",
            lambda: self._seti.patch(f"/tasks/{task.get('id')}", {"profile_id": profile.get("id")}),
        )
        view = await self._seti.get(f"/tasks/{task.get('id')}/access")
        aws = view.get("aws") if isinstance(view, dict) else None
        aws_off = (
            f" Its AWS role stays off until the user turns AWS on in {title}'s settings."
            if isinstance(aws, dict) and aws.get("state") == "off"
            else ""
        )
        return ToolResult(
            f"{title} uses the credentials {name} from its next turn.{aws_off}",
            clip(f"{title} now uses {name}", 70),
        )
