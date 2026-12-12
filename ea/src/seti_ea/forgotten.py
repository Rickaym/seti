"""The agents resting on a pull request that has gone quiet, as the overview reads them."""

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any

from seti_ea.format import parse_time, plural, pr_label
from seti_ea.toolkit import title_of

SHOWN = 5
WAITS = {"review": ", a review or comment waits on it", "checks": ", its checks fail"}


def _quiet_for(since: Any, now: datetime) -> str:
    when = parse_time(since)
    if when is None:
        return ""
    days = max(1, int((now - when).total_seconds()) // 86400)
    return f" quiet for {plural(days, 'day')}"


def forgotten_line(tasks: Sequence[Mapping[str, Any]], now: datetime) -> str:
    """One line naming the forgotten agents, quiet the longest first; empty when none are."""
    quiet: list[tuple[Mapping[str, Any], Mapping[str, Any]]] = [
        (t, q) for t in tasks if isinstance(q := t.get("quiet_pr"), Mapping)
    ]
    if not quiet:
        return ""
    quiet.sort(key=lambda pair: str(pair[1].get("since", "")))
    named = "; ".join(
        f"{title_of(t)} ({pr_label(str(q.get('url', '')))}{_quiet_for(q.get('since'), now)}"
        f"{WAITS.get(str(q.get('cause')), '')})"
        for t, q in quiet[:SHOWN]
    )
    more = f"; and {len(quiet) - SHOWN} more" if len(quiet) > SHOWN else ""
    return f"Forgotten: {plural(len(quiet), 'resting agent')} with a quiet PR: {named}{more}."
