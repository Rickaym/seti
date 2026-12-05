"""Requests Seti answered for the user, by Away or a timeout, that wait for the user to acknowledge."""

from collections.abc import Mapping
from datetime import datetime
from typing import Any

from seti_ea.format import ago, plural
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import ToolError, ToolResult, arg_bool, arg_str, dicts

ID_CHARS = 8
WHAT_CHARS = 160
OUTCOMES = {
    "denied": "Denied",
    "answered": "Answered",
    "shelved": "Shelved",
    "expired": "Expired",
    "allowed": "Allowed once in Flow",
}
REASONS = {"away": "while the user was away", "timed_out": "with no answer in time"}


async def missed_rows(seti: SetiClient, task_id: str | None = None) -> list[dict[str, Any]]:
    """The missed rows that wait, newest first, of every agent or one."""
    listed = await seti.get("/requests/acks", {"task_id": task_id} if task_id else None)
    return dicts(listed.get("acks")) if isinstance(listed, dict) else []


def _row_line(row: Mapping[str, Any], now: datetime) -> str:
    short = str(row.get("id", ""))[:ID_CHARS]
    what = " ".join(str(row.get("what", "")).split())[:WHAT_CHARS]
    count = row.get("count")
    times = f", {count} times" if isinstance(count, int) and count > 1 else ""
    outcome = OUTCOMES.get(str(row.get("outcome")), "Answered")
    reason = REASONS.get(str(row.get("reason")), "")
    when = ago(row.get("last_at"), now)
    return f"- [{short}] {row.get('task_title')}: {outcome} {reason}{times}, {when}: {what}"


def missed_lines(rows: list[dict[str, Any]], now: datetime) -> list[str]:
    """The missed rows for search_seti's requests scope; empty when none wait."""
    if not rows:
        return []
    head = (
        f"{plural(len(rows), 'missed request')} Seti answered for the user and allowed nothing; "
        "acknowledge one, or tell its agent it may ask again, only when the user says so:"
    )
    return [head, *[_row_line(row, now) for row in rows]]


class MissedAnswers:
    """Acknowledges a missed request, or tells its agent it may ask again, on the user's word."""

    def __init__(self, seti: SetiClient) -> None:
        self._seti = seti

    async def find(self, ref: str) -> dict[str, Any] | None:
        """The missed row the reference names, or None when it names none."""
        if len(ref) < ID_CHARS:
            return None
        found = [
            row for row in await missed_rows(self._seti) if str(row.get("id", "")).startswith(ref.lower())
        ]
        if len(found) > 1:
            raise ToolError(f"Several missed requests match {ref}; use the full id.", "Several requests")
        return found[0] if found else None

    async def acknowledge_all(self) -> ToolResult:
        """Acknowledges every missed request; nothing is allowed."""
        try:
            done = await self._seti.post("/requests/acks/acknowledge", {"all": True})
        except SetiError as e:
            raise ToolError(f"Seti did not take it: {e.detail or e.title}", "Not done") from e
        count = done.get("acknowledged", 0) if isinstance(done, dict) else 0
        return ToolResult(
            f"Acknowledged {plural(int(count), 'missed request')}; nothing was allowed.", "Acknowledged"
        )

    async def answer(self, row: Mapping[str, Any], args: Mapping[str, Any]) -> ToolResult:
        title = row.get("task_title")
        try:
            if arg_str(args, "decision", required=False) == "retry":
                await self._seti.post(f"/requests/acks/{row.get('id')}/retry", {})
                return ToolResult(f"Told {title} it may ask again.", "Told to retry")
            if arg_bool(args, "dismiss"):
                await self._seti.post("/requests/acks/acknowledge", {"ids": [row.get("id")]})
                return ToolResult(f"Acknowledged. Nothing was allowed for {title}.", "Acknowledged")
        except SetiError as e:
            raise ToolError(f"Seti did not take it: {e.detail or e.title}", "Not done") from e
        raise ToolError(
            "A missed request was already answered by Seti: acknowledge it with dismiss, or tell its "
            "agent to ask again with decision retry.",
            "Acknowledge or retry",
        )
