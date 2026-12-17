"""The tool that sets an agent's role, the one role pack in its system prompt, and its desk."""

from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from seti_ea.desk import (
    DESK_ARG,
    desk_effect,
    desk_line,
    desk_on,
    parse_desk,
    read_desk,
    remove_desk,
    save_desk,
    thread_line,
    turn_desk_off,
)
from seti_ea.format import and_list, clip
from seti_ea.gate import CONFIRMED, Confirmations, ask, gate_key
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import (
    TASK_REF,
    ToolError,
    ToolResult,
    ToolSpec,
    arg_bool,
    arg_str,
    dicts,
    name_of,
    only,
    pick,
    title_of,
)

Handler = Callable[[Mapping[str, Any]], Awaitable[ToolResult]]
TaskResolver = Callable[[str], Awaitable[dict[str, Any]]]

NAME_MAX = 80

ROLE_SPECS: list[ToolSpec] = [
    ToolSpec(
        "set_agent_role",
        "Give an agent a role, replacing the one it has, or remove it; or save or remove its desk. A "
        "role is a context pack of kind role the user wrote, in its system prompt right after the "
        "Seti guide from its next turn; list_context_packs lists them. Pass role to pick one by name, "
        "or text to create a new role pack and give it to the agent. A desk is the form people will "
        "use the agent through, saved whole; people cannot use it yet. Pass only task to read the "
        "role and the desk. Only when the user asks. Needs the user's yes.",
        {
            "task": TASK_REF,
            "role": {"type": "string", "description": "The role pack's name as the user said it."},
            "text": {
                "type": "string",
                "description": "The whole text of a new role pack; its first line sums it up.",
            },
            "name": {
                "type": "string",
                "description": 'The new role pack\'s name with text; "<task title> role" when left out.',
            },
            "clear": {"type": "boolean", "description": "true to leave the agent without a role."},
            "desk": DESK_ARG,
            "remove_desk": {"type": "boolean", "description": "true to remove the agent's desk."},
            "desk_off": {
                "type": "boolean",
                "description": "true to turn the agent's desk off; only the user turns a desk on, in Seti.",
            },
            "confirmed": CONFIRMED,
        },
        ["task"],
    ),
]


async def role_of(seti: SetiClient, task: Mapping[str, Any]) -> dict[str, Any] | None:
    """The role pack linked to the agent, as the task's pack list names it."""
    linked = dicts(await seti.get(f"/tasks/{task.get('id')}/context-packs"))
    return next((p for p in linked if p.get("kind") == "role"), None)


async def role_lines(seti: SetiClient, task: Mapping[str, Any]) -> list[str]:
    """The agent's role, for get_task."""
    role = await role_of(seti, task)
    if role is None:
        return ["No role."]
    return [f"Role: the role pack {name_of(role)}, in its system prompt; get_context_pack reads it."]


def _refused(e: SetiError) -> ToolError:
    return ToolError(
        f"Seti did not change the role: {e.detail or e.title}",
        clip(f"Not done: {e.detail or e.title}", 70),
    )


class RoleTools:
    """The EA's tool for an agent's role pack, through the routes the UI calls."""

    def __init__(self, seti: SetiClient, resolve_task: TaskResolver, confirmations: Confirmations) -> None:
        self._seti = seti
        self._resolve = resolve_task
        self._gate = confirmations
        self.handlers: dict[str, Handler] = {"set_agent_role": self.set_agent_role}

    async def _role_pack(self, ref: str) -> dict[str, Any]:
        roles = [p for p in dicts(await self._seti.get("/context/packs")) if p.get("kind") == "role"]
        hint = f"The roles are {and_list([name_of(p) for p in roles])}." if roles else "There are no roles."
        found = pick(roles, ref, lambda p: str(p.get("id", "")), name_of, lambda _p: [])
        return only(found, ref, "role pack", name_of, f"{hint} Pass text to create a new one.")

    async def _link(self, task: Mapping[str, Any], pack_id: Any) -> None:
        try:
            await self._seti.put(f"/tasks/{task.get('id')}/role", {"pack_id": pack_id})
        except SetiError as e:
            if e.status in (400, 404):
                raise _refused(e) from e
            raise

    async def set_agent_role(self, args: Mapping[str, Any]) -> ToolResult:
        ref = arg_str(args, "task")
        clear = arg_bool(args, "clear")
        role = arg_str(args, "role", required=False)
        text = arg_str(args, "text", required=False)
        desk_text = arg_str(args, "desk", required=False)
        remove = arg_bool(args, "remove_desk")
        off = arg_bool(args, "desk_off")
        if sum([clear, bool(role), bool(text), bool(desk_text), remove, off]) > 1:
            raise ToolError(
                "Pass at most one of role (a role pack's name), text (a new role), clear, desk, "
                "remove_desk or desk_off.",
                "Unclear role",
            )
        task = await self._resolve(ref)
        title = title_of(task)
        if off:
            return await self._desk_off(args, task, title)
        if desk_text or remove:
            return await self._desk(args, task, title, parse_desk(desk_text) if desk_text else None)
        current = await role_of(self._seti, task)
        if not (clear or role or text):
            role_line = (
                f"{title} has no role." if current is None else f"{title} has the role {name_of(current)}."
            )
            on = await desk_on(self._seti, task)
            desk_words = desk_line(title, await read_desk(self._seti, task), on)
            if on:
                desk_words += await thread_line(self._seti, task)
            return ToolResult(f"{role_line} {desk_words}", clip(f"Role and desk of {title}", 70))
        if clear:
            return await self._clear(args, task, title, current)
        if text:
            return await self._create(args, task, title, text)
        pack = await self._role_pack(role)
        if current is not None and current.get("id") == pack.get("id"):
            return ToolResult(
                f"{title} already has the role {name_of(pack)}.", clip(f"{title} unchanged", 70)
            )
        if not await self._gate.cleared(
            gate_key("set_agent_role", task.get("id"), pack.get("id")), arg_bool(args, "confirmed")
        ):
            instead = f" in place of {name_of(current)}" if current is not None else ""
            effect = f"This gives {title} the role {name_of(pack)}{instead} from its next turn."
            return ask("set_agent_role", args, effect, f"give {title} the role {name_of(pack)}")
        await self._link(task, pack.get("id"))
        done = f"Gave {title} the role {name_of(pack)}"
        return ToolResult(f"{done}; it applies from its next turn.", clip(done, 70))

    async def _desk_off(self, args: Mapping[str, Any], task: Mapping[str, Any], title: str) -> ToolResult:
        key = gate_key("set_agent_role", task.get("id"), "desk_off")
        if not await self._gate.cleared(key, arg_bool(args, "confirmed")):
            effect = f"This turns the desk of {title} off; only you can turn it on again, in Seti."
            return ask("set_agent_role", args, effect, f"turn off the desk of {title}")
        await turn_desk_off(self._seti, task)
        done = f"Turned off the desk of {title}"
        return ToolResult(f"{done}.", clip(done, 70))

    async def _desk(
        self, args: Mapping[str, Any], task: Mapping[str, Any], title: str, desk: dict[str, Any] | None
    ) -> ToolResult:
        key = gate_key("set_agent_role", task.get("id"), "desk", desk)
        on = await desk_on(self._seti, task)
        if not await self._gate.cleared(key, arg_bool(args, "confirmed")):
            if desk is None:
                return ask(
                    "set_agent_role",
                    args,
                    f"This removes the desk of {title}.",
                    f"remove the desk of {title}",
                )
            return ask("set_agent_role", args, desk_effect(title, desk, on), f"save the desk of {title}")
        if desk is None:
            await remove_desk(self._seti, task)
            done = f"Removed the desk of {title}"
            return ToolResult(f"{done}.", clip(done, 70))
        revision = await save_desk(self._seti, task, desk)
        done = f"Saved revision {revision} of the desk of {title}"
        off = " The desk was on, so it is off until the user turns it on again." if on else ""
        return ToolResult(f"{done}; people cannot use it yet.{off}", clip(done, 70))

    async def _clear(
        self, args: Mapping[str, Any], task: Mapping[str, Any], title: str, current: Mapping[str, Any] | None
    ) -> ToolResult:
        if current is None:
            return ToolResult(f"{title} has no role.", clip(f"{title} unchanged", 70))
        if not await self._gate.cleared(
            gate_key("set_agent_role", task.get("id"), None), arg_bool(args, "confirmed")
        ):
            effect = (
                f"This removes the role {name_of(current)} from {title} from its next turn; the pack stays."
            )
            return ask("set_agent_role", args, effect, f"remove the role of {title}")
        await self._link(task, None)
        done = f"Removed the role of {title}"
        return ToolResult(f"{done}; it applies from its next turn.", clip(done, 70))

    async def _create(
        self, args: Mapping[str, Any], task: Mapping[str, Any], title: str, text: str
    ) -> ToolResult:
        name = (arg_str(args, "name", required=False) or f"{title} role")[:NAME_MAX]
        if not await self._gate.cleared(
            gate_key("set_agent_role", task.get("id"), name, text), arg_bool(args, "confirmed")
        ):
            effect = (
                f"This creates the role pack {name} and gives it to {title} from its next turn: "
                f'"{clip(text, 300)}"'
            )
            return ask("set_agent_role", args, effect, f"create the role {name} for {title}")
        try:
            pack = await self._seti.post(
                "/context/packs", {"name": name, "description": "", "body": text, "kind": "role"}
            )
        except SetiError as e:
            if e.status in (400, 409):
                raise _refused(e) from e
            raise
        await self._link(task, pack.get("id") if isinstance(pack, dict) else None)
        done = f"Created the role {name} and gave it to {title}"
        return ToolResult(f"{done}; it applies from its next turn.", clip(done, 70))
