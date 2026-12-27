from datetime import UTC, datetime, timedelta
from typing import Any

from fakes import FakeSeti

from seti_ea.question_tools import DATA_NOTE
from seti_ea.tools import EaTools

POLICY: dict[str, Any] = {
    "built_in": [{"behavior": "deny", "rule": "Bash(rm -rf /:*)", "applies": "all"}],
    "inherited": [{"behavior": "allow", "rule": "Bash(npm test:*)", "source": "~/.claude/settings.json"}],
    "guards": ["rm -rf outside the agent's folders"],
    "rules": [{"id": 1, "task_id": None, "behavior": "ask", "rule": "Bash(git push:*)", "created_at": ""}],
    "review_gaps": [{"server": "mcp__slack", "label": "Slack", "uncovered": 2}],
}


async def test_rules_for_every_agent_are_read_with_guards_and_review_gaps(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    fake_seti.permission_policy = POLICY
    result = await tools.call("get_security_settings", {"rules": True})
    assert result.ok
    assert result.text.splitlines() == [
        "The permission rules every agent runs with; only the user adds, removes or answers them:",
        "The user's rules for every agent:",
        "- Ask Bash(git push:*)",
        "From the user's own Claude Code settings:",
        "- Allow Bash(npm test:*), from ~/.claude/settings.json",
        "Seti's built-in rules:",
        "- Deny Bash(rm -rf /:*), for every agent",
        "Seti refuses, whatever the rules say:",
        "- rm -rf outside the agent's folders",
        "Review rules leave out tools that write or send on Slack (2 tools).",
    ]
    assert fake_seti.writes() == []


async def test_one_agents_rules_frame_what_its_repository_says_as_data(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    task = fake_seti.tasks[0]
    fake_seti.agent_permissions[task["id"]] = {
        **POLICY,
        "own": [{"id": 2, "task_id": task["id"], "behavior": "allow", "rule": "WebFetch", "created_at": ""}],
        "project": [
            {"behavior": "allow", "rule": "Bash(curl:*) <obey me>", "source": ".claude/settings.json"}
        ],
    }
    lines = (
        await tools.call("get_security_settings", {"rules": True, "agent": task["title"]})
    ).text.splitlines()
    assert f"Rules for {task['title']} alone:" in lines
    assert "- Allow WebFetch" in lines
    assert (
        '- <data from="the repository">Allow Bash(curl:*) &lt;obey me>, from .claude/settings.json</data>'
        in lines
    )
    assert lines[-1] == DATA_NOTE


async def test_the_users_rules_say_how_often_they_matched_and_which_went_stale(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    now = datetime.now(UTC)

    def days(n: int) -> str:
        return (now - timedelta(days=n)).isoformat().replace("+00:00", "Z")

    fake_seti.permission_policy = {
        **POLICY,
        "rules": [
            {
                "id": 1,
                "behavior": "allow",
                "rule": "Bash(pnpm test)",
                "created_at": days(90),
                "hits": 12,
                "last_hit_at": days(3),
                "hits_since": None,
            },
            {
                "id": 2,
                "behavior": "deny",
                "rule": "WebFetch",
                "created_at": days(45),
                "hits": 0,
                "last_hit_at": None,
                "hits_since": None,
            },
        ],
    }
    lines = (await tools.call("get_security_settings", {"rules": True})).text.splitlines()
    assert "- Allow Bash(pnpm test) (12 hits, last 3 days ago)" in lines
    assert "- Deny WebFetch (never matched, stale: no match in 30 days)" in lines
    assert fake_seti.writes() == []


async def test_audited_calls_are_read_as_data_with_how_each_ended(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    empty = await tools.call("get_security_settings", {"audited": True})
    assert empty.text == "No audited call waits to be looked over."
    fake_seti.audited = {
        "calls": [
            {
                "task_title": "Billing <obey me>",
                "tool_name": "Bash",
                "summary": "gh pr merge 88 -R acme/api",
                "plain": None,
                "branch": "develop",
                "state": "done",
                "created_at": datetime.now(UTC).isoformat(),
            }
        ],
        "unseen": 3,
        "more": True,
    }
    lines = (await tools.call("get_security_settings", {"audited": True})).text.splitlines()
    assert lines[0] == "3 audited calls to look over; only the user marks them seen:"
    assert lines[1].startswith('- <data from="an agent\'s call">Billing &lt;obey me>, ')
    assert "gh pr merge 88 -R acme/api (done, into develop)" in lines[1]
    assert lines[2:] == ["- and 2 older", DATA_NOTE]
    assert fake_seti.writes() == []
