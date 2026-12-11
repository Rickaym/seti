"""Which tools agents used, for seti_overview with usage, and account limits, for account_status."""

from collections.abc import Callable, Mapping
from datetime import datetime
from typing import Any

from seti_ea.format import ago, plural, until
from seti_ea.toolkit import dicts

USAGE_QUERY: dict[str, str | int] = {"workspace": "all", "days": "30"}
TOP = 6
TOP_HOURS = 3


def _num(fields: Mapping[str, Any], key: str) -> int:
    value = fields.get(key)
    return int(value) if isinstance(value, int | float) else 0


def _rate(part: int, whole: int) -> str:
    if whole <= 0:
        return "0%"
    percent = part / whole * 100
    return f"{percent:.1f}%" if 0 < percent < 10 else f"{round(percent)}%"


def _calls(row: Mapping[str, Any], label: str) -> str:
    calls = _num(row, "calls")
    return f"{row.get(label)} {calls:,} ({_rate(_num(row, 'errors'), calls)} errors)"


def _tool(row: Mapping[str, Any]) -> str:
    return _calls(row, "name")


def _listed(title: str, rows: list[dict[str, Any]], line: Callable[[Mapping[str, Any]], str]) -> list[str]:
    return [f"{title}: " + "; ".join(line(row) for row in rows[:TOP]) + "."] if rows else []


def _server(row: Mapping[str, Any]) -> str:
    calls = _num(row, "calls")
    tools = ", ".join(f"{t.get('name')} {_num(t, 'calls'):,}" for t in dicts(row.get("tools"))[:3])
    return f"{_calls(row, 'server')}, {_rate(_num(row, 'asks'), calls)} asked: {tools}"


def _skill(row: Mapping[str, Any]) -> str:
    return f"{row.get('name')} {_num(row, 'by_agent')} by agents, {_num(row, 'by_user')} typed by you"


def _agent(row: Mapping[str, Any]) -> str:
    days = max(1, _num(row, "active_days"))
    return f"{row.get('agent')} {_num(row, 'calls'):,} calls on {days} days"


def _ask(row: Mapping[str, Any]) -> str:
    denied = _num(row, "asks_denied")
    return f"{row.get('name')} {_num(row, 'asks')} (of {_num(row, 'calls'):,} calls, {denied} denied)"


def usage_lines(report: Any) -> list[str]:
    """The usage report in a few lines: tools, servers, Seti's tools, skills, agents, asks, hours."""
    fields: dict[str, Any] = report if isinstance(report, dict) else {}
    calls = _num(fields, "calls")
    span = f"{fields.get('from')} to {fields.get('to')}, every workspace"
    lines = [f"Agent tool use from {span}: {calls:,} calls, {_rate(_num(fields, 'errors'), calls)} errors."]
    if fields.get("backfilling"):
        lines.append("Older transcripts are still being counted, so earlier days may grow.")
    if calls == 0:
        return lines
    lines += _listed("Top tools", dicts(fields.get("tools")), _tool)
    lines += _listed("MCP servers", dicts(fields.get("servers")), _server)
    lines += _listed("Seti's tools", dicts(fields.get("seti")), _tool)
    lines += _listed("Skills", dicts(fields.get("skills")), _skill)
    lines += _listed("Busiest agents", dicts(fields.get("agents")), _agent)
    lines += _listed("Most asks you answered", dicts(fields.get("asks")), _ask)
    hours = fields.get("hours")
    if isinstance(hours, list) and any(isinstance(h, int) and h > 0 for h in hours):
        busiest = sorted(range(len(hours)), key=lambda h: -_num({"n": hours[h]}, "n"))[:TOP_HOURS]
        lines.append("Busiest hours (UTC): " + ", ".join(f"{h:02d}:00" for h in busiest) + ".")
    return lines


RUNTIME_NAMES = {"claude": "Claude", "codex": "Codex", "gemini": "Gemini", "endpoint": "Custom endpoint"}
LIMIT_ACCOUNTS = 8


def _window(fields: Mapping[str, Any], now: datetime) -> str | None:
    used = fields.get("utilization")
    if not isinstance(used, int | float):
        return None
    resets = f", resets {until(fields.get('resets_at'), now)}" if fields.get("resets_at") else ""
    return f"{fields.get('label') or fields.get('key')} {round(used)} percent used{resets}"


def _account(fields: Mapping[str, Any], now: datetime) -> str:
    runtime = str(fields.get("runtime"))
    about = [RUNTIME_NAMES.get(runtime, runtime)]
    if fields.get("detail"):
        about.append(str(fields.get("detail")))
    head = f"{fields.get('label')} ({', '.join(about)}){', in use' if fields.get('in_use') else ''}"
    windows = [line for line in (_window(w, now) for w in dicts(fields.get("windows"))) if line is not None]
    if windows:
        body = "; ".join(windows) + f", read {ago(fields.get('read_at'), now)}"
    else:
        body = f"no limits to read: {str(fields.get('note') or 'none reported').rstrip('.')}"
    return f"- {head}: {body}. Used by {plural(_num(fields, 'agent_count'), 'agent')}."


def limit_lines(limits: Any, now: datetime) -> list[str]:
    """Every account agents sign in with, nearest a limit first: labels and windows, no secret."""
    fields: dict[str, Any] = limits if isinstance(limits, dict) else {}
    accounts = dicts(fields.get("accounts"))
    if not accounts:
        return []
    lines = ["Accounts agents sign in with, nearest a limit first:"]
    lines += [_account(a, now) for a in accounts[:LIMIT_ACCOUNTS]]
    if len(accounts) > LIMIT_ACCOUNTS:
        lines.append(f"And {plural(len(accounts) - LIMIT_ACCOUNTS, 'more account')}.")
    if fields.get("retry_at"):
        lines.append(f"The last read failed; Seti asks again {until(fields.get('retry_at'), now)}.")
    return lines
