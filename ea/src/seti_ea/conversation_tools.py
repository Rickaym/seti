"""Every task's conversation searched for the exact words, for search_seti's conversations scope."""

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from seti_ea.format import ago, clip, plural
from seti_ea.seti import SetiClient
from seti_ea.toolkit import ToolResult, dicts

ROLES = {"user": "user prompt", "agent": "agent reply", "update": "update"}
LINE_CHARS = 240


def _hit_line(hit: Mapping[str, Any], now: datetime) -> str:
    role = ROLES.get(str(hit.get("role")), "message")
    source = f'task "{hit.get("task_title")}" (link #agents/{hit.get("task_id")})'
    snippet = clip(str(hit.get("snippet", "")), LINE_CHARS)
    return f'- {source}, message {hit.get("message_id")}, {role}, {ago(hit.get("at"), now)}: "{snippet}"'


async def search_conversations(seti: SetiClient, query: str, now: datetime) -> ToolResult:
    """Messages holding all the words, the exact phrase first, then newest first."""
    data = await seti.get("/search", {"q": query})
    found = data if isinstance(data, dict) else {}
    hits = dicts(found.get("hits"))
    if not hits:
        late = " The search ran out of time; more words narrow it." if found.get("timed_out") is True else ""
        return ToolResult(f"No task's conversation holds the words {query}.{late}", "No matches")
    more = found.get("next") is not None
    count = f"{len(hits)}+" if more else str(len(hits))
    lines = [
        f"{count} messages in tasks' conversations hold {query}, the exact phrase first, then newest first:"
    ]
    lines += [_hit_line(hit, now) for hit in hits]
    if more:
        lines.append("More match; more words narrow the search.")
    return ToolResult("\n".join(lines), f"Found {plural(len(hits), 'message')}")
