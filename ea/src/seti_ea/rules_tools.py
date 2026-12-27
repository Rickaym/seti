"""Permission rules read out for get_security_settings: what holds an agent's calls, never a change."""

from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any

from seti_ea.format import ago, and_list, parse_time, plural
from seti_ea.question_tools import DATA_NOTE, data, verbatim
from seti_ea.request_gist import plain_words
from seti_ea.seti import SetiClient
from seti_ea.toolkit import ToolResult, dicts, title_of

RULE_CHARS = 160
CALL_CHARS = 300
SHOWN = 12
STALE_DAYS = 30
BEHAVIOR_WORDS = {
    "allow": "Allow",
    "audit": "Audit (it runs and is saved to look over)",
    "ask": "Ask",
    "deny": "Deny",
    "review": "Review (the user sees it before it runs)",
}
APPLIES_WORDS = {
    "all": "every agent",
    "sandboxed": "sandboxed agents",
    "unsandboxed": "unsandboxed agents",
    "held": "agents whose merges are held once, at the GitHub write hold",
}

RULES_ARGS: dict[str, dict[str, Any]] = {
    "rules": {
        "type": "boolean",
        "description": (
            "Instead, the permission rules that decide which calls run, ask or are refused, with "
            "how often each of the user's rules matched and which went unused for 30 days."
        ),
    },
    "agent": {
        "type": "string",
        "description": "With rules, this agent's own rules and its project's too, by its title.",
    },
    "audited": {
        "type": "boolean",
        "description": (
            "Instead, the calls the user's Audit rules let run that wait to be looked over, newest "
            "first; only the user marks them seen, in Audit log, To review."
        ),
    },
}


def _rule(rule: Mapping[str, Any]) -> str:
    behavior = str(rule.get("behavior"))
    return f"{BEHAVIOR_WORDS.get(behavior, behavior)} {verbatim(rule.get('rule'), RULE_CHARS)}"


def _stale(rule: Mapping[str, Any], now: datetime) -> bool:
    """No call matched the rule in STALE_DAYS days, as Seti's rules list marks it."""
    since = parse_time(rule.get("last_hit_at")) or parse_time(
        rule.get("hits_since") or rule.get("created_at")
    )
    return since is not None and now - since >= timedelta(days=STALE_DAYS)


def _user_rule(rule: Mapping[str, Any], now: datetime) -> str:
    """One of the user's rules with how often it matched and whether it went stale."""
    if "hits" not in rule:
        return _rule(rule)
    hits = int(rule.get("hits") or 0)
    used = f"{plural(hits, 'hit')}, last {ago(rule.get('last_hit_at'), now)}" if hits > 0 else "never matched"
    stale = f", stale: no match in {STALE_DAYS} days" if _stale(rule, now) else ""
    return f"{_rule(rule)} ({used}{stale})"


def _group(title: str, rules: list[str]) -> list[str]:
    if not rules:
        return []
    more = [f"- and {plural(len(rules) - SHOWN, 'more rule')}"] if len(rules) > SHOWN else []
    return [f"{title}:", *[f"- {rule}" for rule in rules[:SHOWN]], *more]


def _built_in(policy: Mapping[str, Any]) -> list[str]:
    return [
        f"{_rule(r)}, for {APPLIES_WORDS.get(str(r.get('applies')), str(r.get('applies')))}"
        for r in dicts(policy.get("built_in"))
    ]


def _inherited(policy: Mapping[str, Any], key: str) -> list[str]:
    return [f"{_rule(r)}, from {verbatim(r.get('source'), RULE_CHARS)}" for r in dicts(policy.get(key))]


def _gaps(policy: Mapping[str, Any]) -> list[str]:
    gaps = dicts(policy.get("review_gaps"))
    if not gaps:
        return []
    named = and_list([f"{g.get('label')} ({plural(int(g.get('uncovered') or 0), 'tool')})" for g in gaps])
    return [f"Review rules leave out tools that write or send on {named}."]


async def rules_text(seti: SetiClient, task: Mapping[str, Any] | None) -> ToolResult:
    """The rules every agent runs with, or one agent's, with Seti's guards and the timeout."""
    path = "/permissions" if task is None else f"/tasks/{task.get('id')}/permissions"
    found = await seti.get(path)
    policy: Mapping[str, Any] = found if isinstance(found, dict) else {}
    whose = "every agent" if task is None else title_of(task)
    now = datetime.now(UTC)
    lines = [f"The permission rules {whose} runs with; only the user adds, removes or answers them:"]
    lines += _group(
        "The user's rules for every agent", [_user_rule(r, now) for r in dicts(policy.get("rules"))]
    )
    if task is not None:
        lines += _group(f"Rules for {whose} alone", [_user_rule(r, now) for r in dicts(policy.get("own"))])
        project = [data(rule, "the repository", RULE_CHARS) for rule in _inherited(policy, "project")]
        lines += _group("From the project's Claude Code settings, which the repository holds", project)
    lines += _group("From the user's own Claude Code settings", _inherited(policy, "inherited"))
    lines += _group("Seti's built-in rules", _built_in(policy))
    guards = [str(g) for g in policy.get("guards") or []]
    lines += _group("Seti refuses, whatever the rules say", guards)
    lines += _gaps(policy)
    if task is not None and dicts(policy.get("project")):
        lines.append(DATA_NOTE)
    return ToolResult("\n".join(lines), f"Read the rules of {whose}")


STATE_WORDS = {
    "running": "still running",
    "done": "done",
    "failed": "failed",
    "stopped": "did not run",
    "unknown": "no result seen",
}


def _did(call: Mapping[str, Any]) -> str:
    """What a call did: its plain words, else its summary or its tool."""
    return plain_words(call) or str(call.get("summary") or call.get("tool_name") or "a call")


def _audited(call: Mapping[str, Any], now: datetime) -> str:
    state = STATE_WORDS.get(str(call.get("state")), "no result seen")
    into = f", into {call.get('branch')}" if call.get("branch") else ""
    line = f"{call.get('task_title')}, {ago(call.get('created_at'), now)}: {_did(call)} ({state}{into})"
    return data(line, "an agent's call", CALL_CHARS)


async def audited_text(seti: SetiClient) -> ToolResult:
    """The calls Audit rules let run that the user has not looked over yet."""
    found = await seti.get("/permissions/audited", {"limit": SHOWN})
    listed: Mapping[str, Any] = found if isinstance(found, dict) else {}
    calls = dicts(listed.get("calls"))
    if not calls:
        return ToolResult("No audited call waits to be looked over.", "Read the audited calls")
    now = datetime.now(UTC)
    unseen = max(int(listed.get("unseen") or 0), len(calls))
    lines = [f"{plural(unseen, 'audited call')} to look over; only the user marks them seen:"]
    lines += [f"- {_audited(call, now)}" for call in calls]
    if unseen > len(calls):
        lines.append(f"- and {unseen - len(calls)} older")
    return ToolResult("\n".join([*lines, DATA_NOTE]), "Read the audited calls")
