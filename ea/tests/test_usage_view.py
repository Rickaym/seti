from fakes import FakeSeti

from seti_ea.tools import EaTools

REPORT = {
    "from": "2026-11-02",
    "to": "2026-12-01",
    "backfilling": True,
    "calls": 1000,
    "errors": 27,
    "daily": [],
    "hours": [0] * 8 + [400, 300] + [0] * 3 + [200] + [0] * 10,
    "tools": [{"name": "Bash", "calls": 720, "errors": 17}],
    "servers": [
        {
            "server": "slack",
            "calls": 100,
            "errors": 8,
            "asks": 26,
            "agents": 3,
            "tools": [{"name": "send_message", "calls": 60}, {"name": "read_thread", "calls": 40}],
        }
    ],
    "seti": [{"name": "set_status", "calls": 50, "errors": 7}],
    "skills": [{"name": "dataviz", "by_agent": 4, "by_user": 1, "agents": 4}],
    "agents": [{"agent": "Builder", "calls": 610, "active_days": 3}],
    "asks": [{"name": "slack/send_message", "asks": 24, "asks_denied": 2, "calls": 60}],
}


async def test_overview_usage_reads_every_workspace_in_names_and_counts(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    fake_seti.usage = REPORT
    result = await tools.call("seti_overview", {"usage": True})
    assert result.ok
    assert result.text.splitlines() == [
        "Agent tool use from 2026-11-02 to 2026-12-01, every workspace: 1,000 calls, 2.7% errors.",
        "Older transcripts are still being counted, so earlier days may grow.",
        "Top tools: Bash 720 (2.4% errors).",
        "MCP servers: slack 100 (8.0% errors), 26% asked: send_message 60, read_thread 40.",
        "Seti's tools: set_status 50 (14% errors).",
        "Skills: dataviz 4 by agents, 1 typed by you.",
        "Busiest agents: Builder 610 calls on 3 days.",
        "Most asks you answered: slack/send_message 24 (of 60 calls, 2 denied).",
        "Busiest hours (UTC): 08:00, 09:00, 13:00.",
    ]
    assert result.summary == "Read which tools agents use"
    asked = [dict(r.url.params) for r in fake_seti.requests if r.url.path == "/api/usage"]
    assert asked == [{"workspace": "all", "days": "30"}]
    assert not fake_seti.posts()


async def test_overview_usage_with_nothing_counted(tools: EaTools, fake_seti: FakeSeti) -> None:
    result = await tools.call("seti_overview", {"usage": True})
    assert result.text.splitlines() == [
        "Agent tool use from 2026-11-02 to 2026-12-01, every workspace: 0 calls, 0% errors."
    ]
