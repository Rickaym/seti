"""An agent's desk through set_agent_role: the form people will use it through, read and saved whole."""

import json
from collections.abc import Mapping
from typing import Any

from seti_ea.format import clip, plural
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import ToolError

DESK_ARG = {
    "type": "string",
    "description": (
        "The whole desk to save in place of the agent's, as JSON: intro (one line above the conversation), "
        "brief (what the desk is for, for the agent), fields (id, label, kind choice, short_text, "
        "long_text, number or date, required, options for a choice, max_length for text) and actions "
        "(id, label, icon question, rocket, checklist, calendar, info, person, mail or star, hint, "
        "and the ids of its fields). Read the current desk first by passing only task."
    ),
}


async def read_desk(seti: SetiClient, task: Mapping[str, Any]) -> dict[str, Any] | None:
    """The agent's stored desk, or None while it has none."""
    found = await seti.get(f"/tasks/{task.get('id')}/desk")
    desk = found.get("desk") if isinstance(found, dict) else None
    return desk if isinstance(desk, dict) else None


def desk_line(title: str, desk: Mapping[str, Any] | None) -> str:
    """The desk in words, with its definition whole so the EA can edit it and save it back."""
    if desk is None:
        return f"{title} has no desk."
    stored = desk.get("definition")
    definition: Mapping[str, Any] = stored if isinstance(stored, dict) else {}
    actions = len(definition.get("actions", []))
    fields = len(definition.get("fields", []))
    return (
        f"The desk of {title}, revision {desk.get('revision')}, has {plural(actions, 'action')} and "
        f"{plural(fields, 'field')}; people cannot use it yet. Definition: {json.dumps(definition)}"
    )


def parse_desk(text: str) -> dict[str, Any]:
    """The desk the EA passed as JSON text, or a refusal saying what is wrong with it."""
    try:
        desk = json.loads(text)
    except json.JSONDecodeError as e:
        raise ToolError(f"Pass desk as JSON: {e.msg} at character {e.pos}.", "Unclear desk") from e
    if not isinstance(desk, dict):
        raise ToolError("Pass desk as one JSON object, the whole desk.", "Unclear desk")
    return desk


def desk_effect(title: str, definition: Mapping[str, Any]) -> str:
    """What saving the desk does, in the words the EA asks the user with."""
    labels = [str(a.get("label", "")) for a in definition.get("actions", []) if isinstance(a, dict)]
    return clip(f"This saves the desk of {title} with the actions {', '.join(labels)}.", 300)


async def save_desk(seti: SetiClient, task: Mapping[str, Any], definition: Mapping[str, Any]) -> int:
    """Saves the desk over the revision stored now; the new revision."""
    current = await read_desk(seti, task)
    body = {"definition": definition, "revision": None if current is None else current.get("revision")}
    try:
        saved = await seti.put(f"/tasks/{task.get('id')}/desk", body)
    except SetiError as e:
        if e.status in (400, 403, 404, 409):
            raise refused(e) from e
        raise
    return int(saved.get("revision", 0)) if isinstance(saved, dict) else 0


async def remove_desk(seti: SetiClient, task: Mapping[str, Any]) -> None:
    try:
        await seti.delete(f"/tasks/{task.get('id')}/desk")
    except SetiError as e:
        if e.status in (403, 404):
            raise refused(e) from e
        raise


def refused(e: SetiError) -> ToolError:
    reason = e.detail or e.title
    return ToolError(f"Seti did not change the desk: {reason}", clip(f"Not done: {reason}", 70))
