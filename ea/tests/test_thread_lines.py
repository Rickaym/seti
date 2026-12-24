from typing import Any

from fakes import TASK_LOGOUT, FakeSeti

from seti_ea.tools import EaTools


def followed(n: int, **extra: Any) -> dict[str, Any]:
    return {
        "id": n,
        "service": "slack",
        "channel": "C0PROJ1234",
        "thread": f"1700000000.00000{n}",
        "url": f"https://acme.slack.com/archives/C0PROJ1234/p170000000000000{n}",
        "replies": n - 1,
        "last_activity_at": "2026-01-01T00:00:00Z",
        "stopped_at": None,
        **extra,
    }


async def test_get_task_lists_the_threads_the_agent_follows(tools: EaTools, fake_seti: FakeSeti) -> None:
    fake_seti.task_threads[TASK_LOGOUT] = [
        followed(1, channel_name="proj"),
        followed(2),
        followed(3, stopped_at="2026-01-02T00:00:00Z"),
    ]
    text = (await tools.call("get_task", {"task": "logout"})).text
    assert "It follows 2 threads it posted in outside Seti, for replies:" in text
    assert "- slack #proj, thread 1700000000.000001 (id 1): 0 replies, last activity" in text
    assert "- slack channel C0PROJ1234, name not known, thread 1700000000.000002" in text
    assert "https://acme.slack.com/archives/C0PROJ1234/p1700000000000002" in text
    assert "000003" not in text


async def test_get_task_names_a_followed_whatsapp_chat(tools: EaTools, fake_seti: FakeSeti) -> None:
    chat = "491701234567@s.whatsapp.net"
    fake_seti.task_threads[TASK_LOGOUT] = [
        followed(1, service="whatsapp", channel=chat, thread=chat, url=None)
    ]
    text = (await tools.call("get_task", {"task": "logout"})).text
    assert f"- whatsapp chat {chat} (id 1): 0 replies, last activity" in text


async def test_get_task_names_a_followed_gmail_thread(tools: EaTools, fake_seti: FakeSeti) -> None:
    mail = "18c2f0a1b2c3d4e5"
    fake_seti.task_threads[TASK_LOGOUT] = [followed(1, service="gmail", channel=mail, thread=mail, url=None)]
    text = (await tools.call("get_task", {"task": "logout"})).text
    assert f"- gmail thread {mail} (id 1): 0 replies, last activity" in text


async def test_get_task_names_followed_threads_by_their_titles(tools: EaTools, fake_seti: FakeSeti) -> None:
    mail = "18c2f0a1b2c3d4e6"
    group = "120363000000000001@g.us"
    chat = "491701234567@s.whatsapp.net"
    fake_seti.task_threads[TASK_LOGOUT] = [
        followed(1, service="gmail", channel=mail, thread=mail, url=None, title="Offsite venue"),
        followed(2, service="whatsapp", channel=group, thread=group, url=None, title="Team lunch"),
        followed(3, service="whatsapp", channel=chat, thread=chat, url=None, title="Dana"),
    ]
    text = (await tools.call("get_task", {"task": "logout"})).text
    assert '- gmail thread "Offsite venue" (id 1)' in text
    assert '- whatsapp group "Team lunch" (id 2)' in text
    assert '- whatsapp chat with "Dana" (id 3)' in text


async def test_get_task_says_nothing_of_threads_when_there_are_none(tools: EaTools) -> None:
    assert "threads it posted in" not in (await tools.call("get_task", {"task": "logout"})).text


async def test_get_task_counts_threads_beyond_the_first_five(tools: EaTools, fake_seti: FakeSeti) -> None:
    fake_seti.task_threads[TASK_LOGOUT] = [followed(n) for n in range(1, 8)]
    assert "- and 2 more threads." in (await tools.call("get_task", {"task": "logout"})).text


async def test_unlink_pr_stops_following_a_thread_after_a_yes(tools: EaTools, fake_seti: FakeSeti) -> None:
    asked = await tools.call("unlink_pr", {"task": "logout", "thread": 2})
    assert "stops Fix the logout button following that thread or chat" in asked.text
    assert fake_seti.writes() == []
    tools.user_turn("yes")
    done = await tools.call("unlink_pr", {"task": "logout", "thread": 2, "confirmed": True})
    assert done.text == "Fix the logout button no longer follows that thread."
    assert fake_seti.writes() == [("POST", f"/api/tasks/{TASK_LOGOUT}/threads/2/stop", {}, {})]


async def test_get_task_marks_kept_follows(tools: EaTools, fake_seti: FakeSeti) -> None:
    fake_seti.task_threads[TASK_LOGOUT] = [
        followed(1, lifetime="kept", every=True, waiting="Waits for Replies on a Slack webhook")
    ]
    text = (await tools.call("get_task", {"task": "logout"})).text
    assert "(id 1, kept, every message): 0 replies" in text
    assert "Waits for Replies on a Slack webhook." in text
    assert "stay followed" not in text


async def test_link_pr_keeps_an_agent_on_a_channel_after_a_yes(tools: EaTools, fake_seti: FakeSeti) -> None:
    link = "https://acme.slack.com/archives/C0PROJ1234"
    asked = await tools.call("link_pr", {"task": "logout", "thread": link})
    assert "follows [link] until the user stops it" in asked.text
    assert fake_seti.writes() == []
    tools.user_turn("yes")
    await tools.call("link_pr", {"task": "logout", "thread": link, "confirmed": True})
    assert fake_seti.writes() == [
        ("POST", f"/api/tasks/{TASK_LOGOUT}/threads", {}, {"place": link, "lifetime": "kept"})
    ]


async def test_link_pr_changes_one_follow_and_needs_a_thread(tools: EaTools, fake_seti: FakeSeti) -> None:
    args = {"task": "logout", "thread": "2", "lifetime": "week"}
    await tools.call("link_pr", args)
    tools.user_turn("yes")
    await tools.call("link_pr", {**args, "confirmed": True})
    path = f"/api/tasks/{TASK_LOGOUT}/threads/2/lifetime"
    assert fake_seti.writes()[-1] == ("PUT", path, {}, {"lifetime": "week"})
    refused = await tools.call("link_pr", {"task": "logout", "lifetime": "week", "confirmed": True})
    assert refused.text.startswith("Name the thread")
    assert fake_seti.writes()[-1][1] == path
