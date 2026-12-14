from fakes import FakeSeti

from seti_ea.tools import EaTools

HIT = {
    "task_id": "t-gateway",
    "task_title": "Gateway work",
    "task_color": None,
    "workspace_id": "w1",
    "archived": False,
    "message_id": 4211,
    "at": "2026-09-27T10:00:00.000Z",
    "role": "agent",
    "snippet": "We should roll back the canary before lunch.",
    "matches": [[10, 14]],
}


async def test_search_seti_finds_the_exact_words_in_every_conversation(
    tools: EaTools, fake_seti: FakeSeti
) -> None:
    fake_seti.conversation_hits = [
        HIT,
        {**HIT, "message_id": 12, "role": "user", "snippet": "Roll back the canary"},
    ]
    result = await tools.call("search_seti", {"query": "roll back", "in": "conversations"})
    assert result.ok
    lines = result.text.splitlines()
    assert (
        lines[0]
        == "2 messages in tasks' conversations hold roll back, the exact phrase first, then newest first:"
    )
    assert lines[1].startswith('- task "Gateway work" (link #agents/t-gateway), message 4211, agent reply, ')
    assert lines[1].endswith(': "We should roll back the canary before lunch."')
    assert ", message 12, user prompt, " in lines[2]
    empty = await tools.call("search_seti", {"query": "kubernetes", "in": "conversations"})
    assert empty.text == "No task's conversation holds the words kubernetes."
