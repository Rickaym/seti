"""Which tools, MCP servers and skills agents used, read for seti_overview with usage."""

from collections.abc import Callable, Mapping
from typing import Any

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
