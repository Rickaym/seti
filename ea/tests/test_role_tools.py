import json
from typing import Any

import pytest
from fakes import TASK_LOGOUT, FakeSeti

from seti_ea.toolkit import ToolResult
from seti_ea.tools import EaTools

LOGOUT = f"/api/tasks/{TASK_LOGOUT}"
LEAD = "7a1c9e2b-3d4f-4a5b-9c6d-1e2f3a4b5c6d"
OWN = "4b2e8f6a-1c3d-4e5f-8a9b-0c1d2e3f4a5b"
TEXT = "Lead: you delegate the logout work.\n- Hand implementation to background subagents."


@pytest.fixture(autouse=True)
def role_packs(fake_seti: FakeSeti) -> None:
    fake_seti.packs.extend(
        [
            {
                "id": LEAD,
                "name": "Lead",
                "description": "",
                "body": "Lead: delegate.",
                "kind": "role",
            },
            {"id": OWN, "name": "Release owner", "description": "", "body": "Own it.", "kind": "role"},
        ]
    )


async def confirm(tools: EaTools, name: str, args: dict[str, Any]) -> tuple[ToolResult, ToolResult]:
    asked = await tools.call(name, args)
    tools.user_turn("yes")
    done = await tools.call(name, {**args, "confirmed": True})
    return asked, done


async def test_set_role_asks_first_then_links_the_role_pack(tools: EaTools, fake_seti: FakeSeti) -> None:
    asked, done = await confirm(tools, "set_agent_role", {"task": "logout", "role": "lead"})
    assert "Not done yet" in asked.text
    assert "gives Fix the logout button the role Lead from its next turn" in asked.text
    assert asked.summary == "Asked first: give Fix the logout button the role Lead"
    assert done.text == "Gave Fix the logout button the role Lead; it applies from its next turn."
    assert fake_seti.writes() == [("PUT", f"{LOGOUT}/role", {}, {"pack_id": LEAD})]


async def test_another_role_replaces_the_current_one(tools: EaTools, fake_seti: FakeSeti) -> None:
    await confirm(tools, "set_agent_role", {"task": "logout", "role": "Lead"})
    same = await tools.call("set_agent_role", {"task": "logout", "role": "Lead"})
    assert same.text == "Fix the logout button already has the role Lead."
    asked, _ = await confirm(tools, "set_agent_role", {"task": "logout", "role": "Release owner"})
    assert "the role Release owner in place of Lead" in asked.text
    roles = [p["name"] for p in fake_seti.task_packs[TASK_LOGOUT] if p["kind"] == "role"]
    assert roles == ["Release owner"]


async def test_set_role_with_confirmed_but_unasked_only_asks(tools: EaTools, fake_seti: FakeSeti) -> None:
    tools.user_turn("yes")
    result = await tools.call("set_agent_role", {"task": "logout", "role": "Lead", "confirmed": True})
    assert result.text.startswith("You had not put this to the user yet.")
    assert fake_seti.writes() == []


async def test_creates_a_role_pack_from_text_after_a_yes(tools: EaTools, fake_seti: FakeSeti) -> None:
    asked, done = await confirm(tools, "set_agent_role", {"task": "logout", "text": TEXT})
    assert (
        "creates the role pack Fix the logout button role and gives it to Fix the logout button" in asked.text
    )
    assert done.text == (
        "Created the role Fix the logout button role and gave it to Fix the logout button; "
        "it applies from its next turn."
    )
    body = {"name": "Fix the logout button role", "description": "", "body": TEXT, "kind": "role"}
    assert fake_seti.writes() == [
        ("POST", "/api/context/packs", {}, body),
        ("PUT", f"{LOGOUT}/role", {}, {"pack_id": "new-pack"}),
    ]


async def test_a_taken_name_is_refused(tools: EaTools, fake_seti: FakeSeti) -> None:
    args = {"task": "logout", "text": TEXT, "name": "Release owner"}
    _, done = await confirm(tools, "set_agent_role", args)
    assert not done.ok
    assert done.text.startswith('Seti did not change the role: A context pack named "Release owner"')


async def test_clear_role_and_refuse_unclear_calls(tools: EaTools, fake_seti: FakeSeti) -> None:
    none = await tools.call("set_agent_role", {"task": "logout", "clear": True})
    assert none.text == "Fix the logout button has no role."
    await confirm(tools, "set_agent_role", {"task": "logout", "role": "Lead"})
    asked, done = await confirm(tools, "set_agent_role", {"task": "logout", "clear": True})
    assert "removes the role Lead from Fix the logout button from its next turn; the pack stays" in asked.text
    assert done.text == "Removed the role of Fix the logout button; it applies from its next turn."
    assert fake_seti.writes()[-1] == ("PUT", f"{LOGOUT}/role", {}, {"pack_id": None})
    both = await tools.call("set_agent_role", {"task": "logout", "role": "Lead", "text": TEXT})
    assert not both.ok
    assert both.text.startswith("Pass at most one of role")
    read = await tools.call("set_agent_role", {"task": "logout"})
    assert read.text == "Fix the logout button has no role. Fix the logout button has no desk."


async def test_unknown_role_lists_the_roles(tools: EaTools) -> None:
    result = await tools.call("set_agent_role", {"task": "logout", "role": "Triage sources"})
    assert not result.ok
    assert "The roles are Lead and Release owner." in result.text


async def test_role_packs_are_given_by_set_agent_role_only(tools: EaTools, fake_seti: FakeSeti) -> None:
    link = await tools.call("link_context_pack", {"task": "logout", "pack": "Lead"})
    assert not link.ok
    assert link.text.startswith("Lead is a role; give it with set_agent_role")
    default = await tools.call("update_context_pack", {"pack": "Release owner", "linked_by_default": True})
    assert not default.ok
    listed = (await tools.call("list_context_packs", {})).text
    assert "- Lead (about 2 words; a role, given per agent with set_agent_role)" in listed
    assert fake_seti.writes() == []


async def test_get_task_shows_the_role_pack(tools: EaTools) -> None:
    assert "No role." in (await tools.call("get_task", {"task": "logout"})).text
    await confirm(tools, "set_agent_role", {"task": "logout", "role": "Lead"})
    text = (await tools.call("get_task", {"task": "logout"})).text
    assert "Role: the role pack Lead, in its system prompt; get_context_pack reads it." in text


async def test_a_role_runs_on_a_runtime_after_a_yes(tools: EaTools, fake_seti: FakeSeti) -> None:
    args = {"pack": "Lead", "runtime": "codex", "model": "gpt-5.5"}
    asked, done = await confirm(tools, "update_context_pack", args)
    assert "runs agents in it on codex with gpt-5.5" in asked.text
    assert done.ok
    assert fake_seti.writes() == [
        ("PUT", f"/api/context/packs/{LEAD}/runtime", {}, {"runtime": "codex", "model": "gpt-5.5"})
    ]
    reference = await tools.call("update_context_pack", {"pack": "Seti guide", "runtime": "codex"})
    assert not reference.ok


async def test_start_task_names_a_role(tools: EaTools, fake_seti: FakeSeti) -> None:
    await tools.call("start_task", {"prompt": "Review PR 12", "role": "Reviewer"})
    assert fake_seti.writes()[-1][3] == {"prompt": "Review PR 12", "role": "Reviewer"}


DESK: dict[str, Any] = {
    "intro": "Your first weeks, one step at a time.",
    "brief": "Help new joiners.",
    "fields": [{"id": "question", "label": "Your question", "kind": "long_text", "max_length": 500}],
    "actions": [{"id": "ask", "label": "Ask a question", "icon": "question", "fields": ["question"]}],
}


async def test_a_desk_is_saved_whole_after_a_yes_read_back_and_removed(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    asked, done = await confirm(tools, "set_agent_role", {"task": "logout", "desk": json.dumps(DESK)})
    assert (
        "This saves the desk of Fix the logout button with the actions Ask a question; the fields Your "
        'question; the intro "Your first weeks, one step at a time."; and a brief that starts: "Help new '
        'joiners."'
    ) in asked.text
    assert done.text == "Saved revision 1 of the desk of Fix the logout button; people cannot use it yet."
    assert fake_seti.writes()[-1] == ("PUT", f"{LOGOUT}/desk", {}, {"definition": DESK, "revision": None})
    _, again = await confirm(
        tools, "set_agent_role", {"task": "logout", "desk": json.dumps({**DESK, "intro": "Hi."})}
    )
    assert again.text.startswith("Saved revision 2")
    read = (await tools.call("set_agent_role", {"task": "logout"})).text
    assert "The desk of Fix the logout button, revision 2, has 1 action and 1 field" in read
    assert '"intro": "Hi."' in read
    _, removed = await confirm(tools, "set_agent_role", {"task": "logout", "remove_desk": True})
    assert removed.text == "Removed the desk of Fix the logout button."
    _, gone = await confirm(tools, "set_agent_role", {"task": "logout", "remove_desk": True})
    assert gone.text == "Seti did not change the desk: This agent has no desk"


async def test_a_refused_desk_says_why(tools: EaTools) -> None:
    _, done = await confirm(
        tools, "set_agent_role", {"task": "logout", "desk": json.dumps({**DESK, "actions": []})}
    )
    assert not done.ok
    assert done.text == "Seti did not change the desk: actions: a desk takes 1 to 8 actions"


async def test_a_desk_that_is_not_json_is_refused_before_asking(tools: EaTools, fake_seti: FakeSeti) -> None:
    result = await tools.call("set_agent_role", {"task": "logout", "desk": "{intro: hi"})
    assert not result.ok
    assert result.text.startswith("Pass desk as JSON")
    assert fake_seti.writes() == []


async def test_the_yes_for_a_desk_names_what_people_and_the_agent_read_bounded(tools: EaTools) -> None:
    bare = {**DESK, "intro": "", "brief": "", "fields": [], "actions": [{**DESK["actions"][0], "fields": []}]}
    asked = await tools.call("set_agent_role", {"task": "logout", "desk": json.dumps(bare)})
    assert "with the actions Ask a question; no fields; no intro; and no brief." in asked.text
    long = {**DESK, "brief": "Answer only from the onboarding folder. " * 40}
    asked = await tools.call("set_agent_role", {"task": "logout", "desk": json.dumps(long)})
    opening = asked.text.split('a brief that starts: "', 1)[1].split('"', 1)[0]
    assert opening.startswith("Answer only from the onboarding folder.")
    assert opening.endswith("...")
    assert len(opening) <= 160


async def test_a_desk_is_turned_off_after_a_yes_and_reads_on_or_off(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    await confirm(tools, "set_agent_role", {"task": "logout", "desk": json.dumps(DESK)})
    fake_seti.desks_on.add(TASK_LOGOUT)
    assert (
        "has 1 action and 1 field and is on" in (await tools.call("set_agent_role", {"task": "logout"})).text
    )
    asked, done = await confirm(tools, "set_agent_role", {"task": "logout", "desk_off": True})
    assert (
        "This turns the desk of Fix the logout button off; only you can turn it on again, in Seti."
        in asked.text
    )
    assert done.text == "Turned off the desk of Fix the logout button."
    assert fake_seti.writes()[-1] == ("PUT", f"{LOGOUT}/desk/enabled", {}, {"enabled": False})
    assert "and is off" in (await tools.call("set_agent_role", {"task": "logout"})).text
    both = await tools.call("set_agent_role", {"task": "logout", "desk_off": True, "remove_desk": True})
    assert both.text.startswith("Pass at most one of")


async def test_saving_a_desk_that_is_on_says_it_turns_it_off(tools: EaTools, fake_seti: FakeSeti) -> None:
    await confirm(tools, "set_agent_role", {"task": "logout", "desk": json.dumps(DESK)})
    fake_seti.desks_on.add(TASK_LOGOUT)
    edited = json.dumps({**DESK, "brief": "Answer from the handbook."})
    asked, done = await confirm(tools, "set_agent_role", {"task": "logout", "desk": edited})
    assert asked.text.count("The desk is on, so this turns the desk off until you turn it on.") == 1
    assert done.text.endswith("The desk was on, so it is off until the user turns it on again.")
    assert "and is off" in (await tools.call("set_agent_role", {"task": "logout"})).text


async def test_reading_a_desk_that_is_on_tells_what_is_on_it(tools: EaTools, fake_seti: FakeSeti) -> None:
    await confirm(tools, "set_agent_role", {"task": "logout", "desk": json.dumps(DESK)})
    fake_seti.desks_on.add(TASK_LOGOUT)
    fake_seti.desk_threads[TASK_LOGOUT] = {
        "cards": [
            {"id": 1, "card": {"title": "Welcome"}},
            {"id": 2, "card": {"title": "Parking on day one"}},
        ],
        "submissions": [{"id": 1, "state": "answered"}, {"id": 2, "state": "waiting"}],
    }
    read = (await tools.call("set_agent_role", {"task": "logout"})).text
    assert (
        "On the desk: 2 cards and 2 submissions, 1 waiting. The newest card, written by the agent, "
        'is titled "Parking on day one".'
    ) in read
