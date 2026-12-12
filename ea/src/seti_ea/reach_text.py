"""One agent's reach as the EA says it: Seti's groups, reasons and levers, never a value."""

from collections.abc import Mapping
from typing import Any

from seti_ea.format import plural
from seti_ea.toolkit import dicts, name_of

GROUP_WORDS = {
    "network": "Network",
    "keys": "Keys",
    "tools": "Tools",
    "files": "Files",
    "seti": "Seti",
    "docker": "Docker",
}
PAGE_WORDS = {
    "sandbox": "Sandbox",
    "credentials": "Credentials",
    "mcp": "MCP servers",
    "runtimes": "Runtimes",
}
# Each state as the summary says it, in the order it lists them.
STATE_WORDS = {"on": "on", "limited": "not working", "host": "this machine's own", "off": "off"}
EA_LEVERS = (
    "You may change MCP servers, plugins, context packs and Workers on the user's yes; every other "
    "lever is the user's alone."
)


def _lever(item: Mapping[str, Any], isolation: str) -> str | None:
    """Where the user changes an item; never advice to take a sandboxed agent out of the sandbox."""
    lever = item.get("lever")
    lever = lever if isinstance(lever, dict) else {}
    match lever.get("kind"):
        case "switch":
            closed = lever.get("key") == "sandbox" and isolation == "closed"
            return None if closed else "the user changes it in the agent's access"
        case "page":
            return f"the user changes it in Settings, {PAGE_WORDS.get(str(lever.get('page')), 'its page')}"
        case "allow_host":
            return "the user can allow the host"
        case "sign_in":
            return f"the user signs in to {lever.get('server')}"
        case _:
            return None


def _used(item: Mapping[str, Any]) -> str | None:
    used = item.get("used")
    if not isinstance(used, dict):
        return None
    return f"{plural(int(used.get('requests') or 0), 'use')}, last on {used.get('last_day')}"


def _item(item: Mapping[str, Any], isolation: str) -> str:
    notes = [str(item["detail"])] if item.get("detail") else []
    if item.get("state") != "on":
        why = item.get("why")
        if isinstance(why, dict) and why.get("text"):
            notes.append(str(why["text"]).rstrip("."))
        if (lever := _lever(item, isolation)) is not None:
            notes.append(lever)
    if (used := _used(item)) is not None:
        notes.append(used)
    return f"{name_of(item)} ({'; '.join(notes)})" if notes else name_of(item)


def _group(group: str, items: list[dict[str, Any]], isolation: str) -> str:
    parts = []
    for state, words in STATE_WORDS.items():
        named = [_item(i, isolation) for i in items if i.get("state") == state]
        if named:
            parts.append(f"{words}: {', '.join(named)}")
    return f"{GROUP_WORDS.get(group, group)}: {'; '.join(parts)}"


def reach_text(title: str, reach: Mapping[str, Any]) -> str:
    """What the agent can reach, group by group, with Seti's reason and lever for what is not on."""
    items = dicts(reach.get("items"))
    isolation = str(reach.get("isolation", "closed"))
    lines = [
        _group(group, rows, isolation)
        for group in GROUP_WORDS
        if (rows := [i for i in items if i.get("group") == group])
    ]
    return f"{title}. {'. '.join([*lines, *_reached(reach)])}. {EA_LEVERS}"


REACHED_SHOWN = 5


def _reached(reach: Mapping[str, Any]) -> list[str]:
    """The hosts its proxy let through most in the window, with the day counting began."""
    hosts = dicts(reach.get("reached"))
    if not hosts:
        return []
    shown = [
        f"{h.get('host')} ({plural(int(h.get('requests') or 0), 'request')})" for h in hosts[:REACHED_SHOWN]
    ]
    more = f" and {len(hosts) - REACHED_SHOWN} more" if len(hosts) > REACHED_SHOWN else ""
    since = reach.get("counting_since")
    return [f"Reached in its last {reach.get('days')} days, counted since {since}: {', '.join(shown)}{more}"]
