"""The threads outside Seti an agent posted in and follows for replies, for get_task."""

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from seti_ea.format import ago, plural
from seti_ea.seti import SetiClient
from seti_ea.toolkit import dicts

THREADS_SHOWN = 5
FOLLOW_LIFETIMES = {
    "day": "until a day after its last message, a week at most",
    "week": "until a week after its last message, 30 days at most",
    "kept": "until the user stops it",
}


def _titled(thread: Mapping[str, Any]) -> str | None:
    """A Gmail thread by its subject, a WhatsApp chat by its name; None without a title."""
    title = thread.get("title")
    if not title:
        return None
    if thread.get("service") == "gmail":
        return f'gmail thread "{title}"'
    if thread.get("service") != "whatsapp":
        return None
    group = str(thread.get("channel") or "").endswith("@g.us")
    return f'whatsapp group "{title}"' if group else f'whatsapp chat with "{title}"'


def _where(thread: Mapping[str, Any]) -> str:
    titled = _titled(thread)
    if titled:
        return titled
    if thread.get("service") == "gmail":
        return f"gmail thread {thread.get('thread')}"
    if thread.get("thread") == thread.get("channel"):
        return f"{thread.get('service')} chat {thread.get('channel')}"
    name = thread.get("channel_name")
    channel = f"#{name}" if name else f"channel {thread.get('channel')}, name not known"
    return f"{thread.get('service')} {channel}, thread {thread.get('thread')}"


def _thread_line(thread: Mapping[str, Any], now: datetime) -> str:
    where = _where(thread)
    replies = plural(int(thread.get("replies") or 0), "reply", "replies")
    link = f" {thread.get('url')}" if thread.get("url") else ""
    when = ago(thread.get("last_activity_at"), now)
    kept = ", kept" if thread.get("lifetime") == "kept" else ""
    every = ", every message" if thread.get("every") else ""
    waiting = f" {thread.get('waiting')}." if thread.get("waiting") else ""
    return f"- {where} (id {thread.get('id')}{kept}{every}): {replies}, last activity {when}.{waiting}{link}"


async def thread_lines(seti: SetiClient, task_id: str, now: datetime) -> list[str]:
    """The agent's followed threads, newest activity first; none says nothing."""
    followed = [t for t in dicts(await seti.get(f"/tasks/{task_id}/threads")) if t.get("stopped_at") is None]
    if not followed:
        return []
    shown = followed[:THREADS_SHOWN]
    more = len(followed) - len(shown)
    lines = [f"It follows {plural(len(followed), 'thread')} it posted in outside Seti, for replies:"]
    lines.extend(_thread_line(thread, now) for thread in shown)
    if more > 0:
        lines.append(f"- and {plural(more, 'more thread')}.")
    return lines
