"""The EA's tool for dreams: Dreaming's settings, an agent's dreams, and Dream now."""

from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from seti_ea.format import clip, plural, size_words
from seti_ea.gate import CONFIRMED, Confirmations, ask, gate_key
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import ToolError, ToolResult, ToolSpec, arg_bool, arg_str, dicts, title_of
from seti_ea.workspace_tools import resolve_workspace, workspace_list, workspace_names

SHOWN = 3
FRICTION_SHOWN = 6
FRICTION_DAYS = 14

SETTING_ARGS: dict[str, dict[str, Any]] = {
    "enabled": {"type": "boolean", "description": "true to turn nightly Dreaming on, false to turn it off."},
    "window_start": {"type": "string", "description": "When the window starts, 24-hour HH:MM local time."},
    "window_end": {"type": "string", "description": "When the window ends, HH:MM; no dream starts after it."},
    "zone": {"type": "string", "description": "The IANA zone the window is in, such as Europe/Berlin."},
    "model": {
        "type": "string",
        "enum": ["sonnet", "haiku", "agent"],
        "description": "The model dreams run on; agent means each agent's own model.",
    },
    "dream_budget_usd": {"type": "string", "description": "Most one dream may cost in dollars, 0.1 to 10."},
    "night_budget_usd": {
        "type": "string",
        "description": "Most a night's dreams may cost in dollars, 0.5 to 100.",
    },
    "at_once": {"type": "integer", "description": "How many dreams may run at once, 1 to 3."},
    "cleanups": {
        "type": "boolean",
        "description": "true to let each dream tidy its agent's workspace on its own.",
    },
}

DREAM_SPECS: list[ToolSpec] = [
    ToolSpec(
        "dreams",
        "Dreams: Seti's sandboxed sessions that tidy an agent's memory folder, its unused channel "
        "subscriptions and its workspace, each change undoable. "
        "Without task or workspace: nightly Dreaming's settings and how last night went, or change "
        "them with the setting arguments; with start, Dream now for every agent. With task: the "
        "agent's recent dreams with their reports and clean-ups; with dreaming, switch it in or out "
        "of nightly Dreaming. With workspace and dreaming: switch that workspace's agents together. "
        "With restore, put a trash item back; with undo, subscribe an agent again to a channel a "
        "dream unsubscribed it from; with clean_notes, run Clean notes. With friction: the friction "
        "ledger of the last 14 days, the fleet's and each agent's top patterns, or with task that "
        "agent's, as counts and error codes. Every change needs the user's yes; undo a dream's "
        "change to a memory file with revert_change.",
        {
            "task": {"type": "string", "description": "The agent's title as the user said it."},
            "workspace": {"type": "string", "description": "A workspace's name, to switch its agents."},
            "start": {"type": "boolean", "description": "true to start Dream now for every agent."},
            "restore": {"type": "integer", "description": "A trash item's id, to put it back where it was."},
            "undo": {
                "type": "integer",
                "description": "A dream's configuration change id, to put the subscription back as it was.",
            },
            "dreaming": {
                "type": "boolean",
                "description": "true to switch into nightly Dreaming, false out.",
            },
            "friction": {"type": "boolean", "description": "true to read the friction ledger."},
            "clean_notes": {
                "type": "boolean",
                "description": "true to remove contacts, secrets and credential paths from the lines "
                "dreams wrote into the memory of every agent still waiting for that clean-up.",
            },
            **SETTING_ARGS,
            "confirmed": CONFIRMED,
        },
    ),
]


def _report_lines(report: Mapping[str, Any]) -> list[str]:
    lines = [f"  {clip(str(report.get('summary') or ''), 120)}"]
    for key, word in (
        ("tidied", "Tidied"),
        ("remembered", "Remembered"),
        ("found", "Found"),
    ):
        items = [str(item) for item in report.get(key) or []]
        if items:
            lines.append(f"  {word}: " + "; ".join(clip(item, 120) for item in items))
    return lines


def _run_lines(run: Mapping[str, Any]) -> list[str]:
    reason = f" ({run.get('reason')})" if run.get("reason") else ""
    head = (
        f"- Night of {run.get('night')}: {run.get('state')}{reason}, "
        f"{plural(int(run.get('memory_changes') or 0), 'memory file')} changed, "
        f"${float(run.get('cost_usd') or 0):.2f}"
    )
    report = run.get("report")
    return [head, *(_report_lines(report) if isinstance(report, dict) else [])]


def _settings_line(settings: Mapping[str, Any]) -> str:
    state = "on" if settings.get("enabled") is True else "off"
    zone = settings.get("zone") or "no zone chosen yet"
    return (
        f"Nightly Dreaming is {state}: window {settings.get('window_start')} to {settings.get('window_end')} "
        f"({zone}), model {settings.get('model')}, "
        f"${float(settings.get('dream_budget_usd') or 0):.2f} a dream and "
        f"${float(settings.get('night_budget_usd') or 0):.2f} a night, {settings.get('at_once')} at once."
    )


def _night_line(night: Mapping[str, Any] | None) -> str:
    if not night:
        return "No night has been planned yet."
    runs = dicts(night.get("runs"))
    done = sum(1 for run in runs if run.get("state") in ("done", "stopped"))
    return (
        f"The night of {night.get('night')} ({night.get('state')}): {plural(done, 'agent')} dreamt, "
        f"${float(night.get('cost_usd') or 0):.2f}."
    )


def _totals_line(log: Any) -> str:
    totals = log.get("totals") if isinstance(log, dict) else None
    swept = isinstance(totals, dict) and (totals.get("clones_removed") or totals.get("clones_slimmed"))
    if not isinstance(totals, dict) or not (totals.get("dreams") or swept):
        return "No dream in the last 30 days."
    freed = totals.get("freed")
    every = (
        sum(int(freed.get(k) or 0) for k in ("rebuildable", "clone", "trash"))
        if isinstance(freed, dict)
        else 0
    )
    return (
        f"Last 30 days: {plural(int(totals['dreams']), 'dream')}, ${float(totals.get('cost_usd') or 0):.2f}, "
        f"freed {size_words(every)}, memory {int(totals.get('memory_bytes') or 0):+d} bytes and "
        f"{int(totals.get('index_lines') or 0):+d} index lines, "
        f"{plural(int(totals.get('unsubscribed') or 0), 'subscription')} removed, "
        f"{plural(int(totals.get('clones_removed') or 0), 'finished clone')} removed and "
        f"{int(totals.get('clones_slimmed') or 0)} slimmed."
    )


def _notes_line(log: Any) -> str:
    notes = log.get("notes") if isinstance(log, dict) else None
    if not isinstance(notes, dict):
        return ""
    pending = int(notes.get("pending") or 0)
    done = dicts(notes.get("done"))
    if not pending and not done:
        return ""
    agents = "; ".join(
        f"{row.get('title')}: removed {int(row.get('cleaned') or 0)}, "
        f"left {int(row.get('own') or 0)} of its own"
        for row in done[:SHOWN]
    )
    return f"Clean notes: {plural(pending, 'agent')} waiting." + (
        f" Sensitive lines in dream-written notes: {agents}." if agents else ""
    )


def _cleaned_line(done: Any) -> str:
    fields = done if isinstance(done, dict) else {}
    left = int(fields.get("left") or 0)
    own = int(fields.get("own") or 0)
    wait = "waits" if left == 1 else "wait"
    waiting = f" {plural(left, 'agent')} at work {wait} for the next Clean notes." if left else ""
    return (
        f"Clean notes checked {plural(int(fields.get('agents') or 0), 'agent')} and removed "
        f"{plural(int(fields.get('cleaned') or 0), 'sensitive line')} dreams wrote; "
        f"{plural(own, 'line')} the agents or the user wrote {'stays' if own == 1 else 'stay'}.{waiting}"
    )


def _friction_cost(pattern: Mapping[str, Any]) -> str:
    minutes = round(int(pattern.get("seconds") or 0) / 60)
    parts = [
        plural(int(pattern.get("count") or 0), "time"),
        plural(int(pattern.get("calls") or 0), "call") if pattern.get("calls") else "",
        f"{minutes} min" if minutes else "",
        plural(int(pattern.get("days") or 0), "day"),
        plural(int(pattern.get("agents") or 0), "agent") if "agents" in pattern else "",
        plural(int(pattern.get("others") or 0), "other agent") if pattern.get("others") else "",
        "repeats" if pattern.get("case") else "",
    ]
    return ", ".join(part for part in parts if part)


def _friction_line(pattern: Mapping[str, Any]) -> str:
    return f"- {clip(str(pattern.get('label') or ''), 160)}: {_friction_cost(pattern)}"


def _friction_text(ledger: Any, title: str | None) -> str:
    fields = ledger if isinstance(ledger, dict) else {}
    agents = dicts(fields.get("agents"))
    fleet = dicts(fields.get("fleet"))
    days = fields.get("days") or FRICTION_DAYS
    if not agents and not fleet:
        who = f"{title} has no friction" if title else "No friction"
        return f"{who} in the last {days} days."
    lines: list[str] = []
    if fleet:
        lines.append(f"Friction across agents, last {days} days, by cost:")
        lines.extend(_friction_line(p) for p in fleet[:FRICTION_SHOWN])
    for agent in agents if title else agents[:FRICTION_SHOWN]:
        patterns = dicts(agent.get("patterns"))
        shown = patterns if title else patterns[:SHOWN]
        lines.append(f"{agent.get('title')}, last {days} days:")
        lines.extend(_friction_line(p) for p in shown)
    return "\n".join(lines)


def _setting(args: Mapping[str, Any], key: str) -> Any:
    """A setting argument as Seti takes it: a switch, a count or an amount in dollars."""
    value = args[key]
    try:
        if key in ("enabled", "cleanups"):
            return arg_bool(args, key)
        if key == "at_once":
            return int(value)
        return float(value) if key.endswith("_usd") else str(value).strip()
    except (TypeError, ValueError) as e:
        raise ToolError(f"{key.replace('_', ' ')} must be a number.", "Bad setting") from e


def _trash_line(trash: list[dict[str, Any]]) -> str:
    if not trash:
        return "The trash is empty."
    items = "; ".join(f"{item.get('id')}: {item.get('original_path')}" for item in trash[:5])
    return f"The trash holds {plural(len(trash), 'item')}: {items}."


def _off_line(off: Any, tasks: list[dict[str, Any]], workspaces: dict[str, str]) -> str:
    fields = off if isinstance(off, dict) else {}
    titles = {str(t.get("id")): title_of(t) for t in tasks}
    agents = [titles.get(str(i), str(i)) for i in fields.get("tasks") or []]
    places = [workspaces.get(str(i), str(i)) for i in fields.get("workspaces") or []]
    if not agents and not places:
        return "No agent or workspace is switched out of Dreaming."
    parts = [
        f"agents {', '.join(agents)}" if agents else "",
        f"workspaces {', '.join(places)}" if places else "",
    ]
    return f"Switched out of Dreaming: {'; '.join(p for p in parts if p)}."


def _tidy_line(tidy: Mapping[str, Any]) -> str:
    state = "undone" if tidy.get("state") == "undone" else f"undo id {tidy.get('id')}"
    reason = clip(str(tidy.get("reason") or ""), 120)
    return f"- A dream unsubscribed it from {tidy.get('label')} ({reason}; {state})"


def _cleanup_line(cleanup: Mapping[str, Any]) -> str:
    target = cleanup.get("target")
    if cleanup.get("state") == "refused":
        return f"- A dream's tidy kept {target}: {clip(str(cleanup.get('detail') or ''), 120)}"
    done = "moved into the trash" if cleanup.get("state") == "trashed" else "removed"
    return f"- A dream's tidy {done} {target}, {size_words(cleanup.get('bytes'))} ({cleanup.get('reason')})"


def _change_word(key: str, value: Any) -> str:
    if key == "enabled":
        return f"turns it {'on' if value else 'off'}"
    if key == "cleanups":
        return f"turns the workspace tidy {'on' if value else 'off'}"
    return f"sets {key.replace('_', ' ')} to {value}"


def _change_words(change: Mapping[str, Any]) -> str:
    return ", ".join(_change_word(key, value) for key, value in change.items())


class DreamTools:
    """The EA's dream tool, through the routes Seti's own pages use."""

    def __init__(
        self,
        seti: SetiClient,
        confirmations: Confirmations,
        resolve_task: Callable[[str], Awaitable[dict[str, Any]]],
    ) -> None:
        self._seti = seti
        self._gate = confirmations
        self._resolve_task = resolve_task
        self.handlers: dict[str, Callable[[Mapping[str, Any]], Awaitable[ToolResult]]] = {
            "dreams": self.dreams,
        }

    async def dreams(self, args: Mapping[str, Any]) -> ToolResult:
        if "restore" in args:
            return await self._restore(args)
        if "undo" in args:
            return await self._undo(args)
        if arg_bool(args, "clean_notes"):
            return await self._clean_notes(args)
        if arg_str(args, "workspace", required=False):
            return await self._workspace(args)
        if arg_bool(args, "friction"):
            return await self._friction(args)
        if not arg_str(args, "task", required=False):
            return await (self._start(args) if arg_bool(args, "start") else self._settings(args))
        task = await self._resolve_task(arg_str(args, "task"))
        title = title_of(task)
        if "dreaming" in args:
            return await self._switch_agent(args, task, title)
        if arg_bool(args, "start"):
            raise ToolError("Dream now runs for every agent; call it without task.", "Every agent")
        runs = dicts(await self._seti.get(f"/tasks/{task.get('id')}/dreams"))
        if not runs:
            return ToolResult(f"{title} has not dreamt yet.", "No dreams")
        lines = [f"Recent dreams of {title}, newest first:"]
        for run in runs[:SHOWN]:
            lines.extend(_run_lines(run))
        cleanups = dicts(await self._seti.get("/dreams/cleanups", {"task": str(task.get("id"))}))
        lines.extend(_cleanup_line(c) for c in cleanups[: SHOWN * 3])
        tidies = dicts(await self._seti.get("/dreams/tidies", {"task": str(task.get("id"))}))
        lines.extend(_tidy_line(t) for t in tidies[:SHOWN])
        return ToolResult("\n".join(lines), clip(f"Read the dreams of {title}", 70))

    async def _friction(self, args: Mapping[str, Any]) -> ToolResult:
        params: dict[str, str | int] = {"days": FRICTION_DAYS}
        title: str | None = None
        if arg_str(args, "task", required=False):
            task = await self._resolve_task(arg_str(args, "task"))
            title = title_of(task)
            params["task"] = str(task.get("id"))
        ledger = await self._seti.get("/dreams/friction", params)
        label = f"Read the friction of {title}" if title else "Read the friction ledger"
        return ToolResult(_friction_text(ledger, title), clip(label, 70))

    async def _settings(self, args: Mapping[str, Any]) -> ToolResult:
        change = {key: _setting(args, key) for key in SETTING_ARGS if key in args}
        if not change:
            settings = await self._seti.get("/dreams/settings")
            night = await self._seti.get("/dreams")
            trash = dicts(await self._seti.get("/trash"))
            night_line = _night_line(night if isinstance(night, dict) else None)
            log = await self._seti.get("/dreams/log", {"days": "30"})
            totals = " ".join(part for part in (_totals_line(log), _notes_line(log)) if part)
            off = _off_line(
                await self._seti.get("/dreams/off"),
                dicts(await self._seti.get("/tasks")),
                await workspace_names(self._seti),
            )
            text = f"{_settings_line(settings)} {night_line} {totals} {off} {_trash_line(trash)}"
            return ToolResult(text, "Read Dreaming")
        if not await self._gate.cleared(gate_key("dreams", "settings", change), arg_bool(args, "confirmed")):
            effect = f"This changes nightly Dreaming: {_change_words(change)}."
            return ask("dreams", args, effect, "change Dreaming")
        try:
            settings = await self._seti.put("/dreams/settings", change)
        except SetiError as e:
            if e.status in (400, 403):
                raise ToolError(f"Dreaming was not changed: {e.detail or e.title}", "Not changed") from e
            raise
        return ToolResult(_settings_line(settings), "Changed Dreaming")

    async def _switch_agent(self, args: Mapping[str, Any], task: Mapping[str, Any], title: str) -> ToolResult:
        on = arg_bool(args, "dreaming")
        if not await self._gate.cleared(gate_key("dreams", task.get("id"), on), arg_bool(args, "confirmed")):
            effect = f"This switches {title} {'into' if on else 'out of'} nightly Dreaming."
            return ask("dreams", args, effect, f"switch Dreaming for {title}")
        await self._seti.put(f"/tasks/{task.get('id')}/dreaming", {"on": on})
        return ToolResult(
            f"Switched nightly Dreaming {'on' if on else 'off'} for {title}.",
            clip(f"Dreaming for {title}", 70),
        )

    async def _workspace(self, args: Mapping[str, Any]) -> ToolResult:
        workspace = resolve_workspace(await workspace_list(self._seti), arg_str(args, "workspace"))
        name = str(workspace.get("name"))
        if "dreaming" not in args:
            raise ToolError(
                "Say whether to switch the workspace's agents in or out with dreaming.", "Missing dreaming"
            )
        on = arg_bool(args, "dreaming")
        if not await self._gate.cleared(
            gate_key("dreams", workspace.get("id"), on), arg_bool(args, "confirmed")
        ):
            way = "into" if on else "out of"
            effect = f"This switches every agent in the {name} workspace {way} nightly Dreaming."
            return ask("dreams", args, effect, f"switch Dreaming for {name}")
        await self._seti.put(f"/workspaces/{workspace.get('id')}/dreaming", {"on": on})
        return ToolResult(
            f"Switched nightly Dreaming {'on' if on else 'off'} for the {name} workspace.", "Switched"
        )

    async def _start(self, args: Mapping[str, Any]) -> ToolResult:
        if not await self._gate.cleared(gate_key("dreams", "now"), arg_bool(args, "confirmed")):
            effect = (
                "This starts Dream now: one sandboxed dream of each agent that may dream, one after "
                "another, each tidying its memory, its unused subscriptions and, when that is on, its "
                "workspace, within the night's budget. Each change can be undone."
            )
            return ask("dreams", args, effect, "start Dream now")
        try:
            started = await self._seti.post("/dreams/now", {})
        except SetiError as e:
            if e.status == 409:
                raise ToolError(f"Dream now did not start: {e.detail or e.title}", "Not started") from e
            raise
        queued = int(started.get("queued") or 0) if isinstance(started, dict) else 0
        return ToolResult(f"Dream now started for {plural(queued, 'agent')}, one after another.", "Dream now")

    async def _restore(self, args: Mapping[str, Any]) -> ToolResult:
        item = args.get("restore")
        if not isinstance(item, int) or isinstance(item, bool):
            raise ToolError("Say which trash item to restore by its id.", "Missing restore")
        if not await self._gate.cleared(gate_key("dreams", "restore", item), arg_bool(args, "confirmed")):
            return ask(
                "dreams", args, f"This puts trash item {item} back where it was.", "restore from the trash"
            )
        try:
            restored = await self._seti.post(f"/trash/{item}/restore", {})
        except SetiError as e:
            if e.status in (404, 409):
                raise ToolError(f"Not restored: {e.detail or e.title}", "Not restored") from e
            raise
        return ToolResult(f"Restored {restored.get('original_path')}.", "Restored")

    async def _clean_notes(self, args: Mapping[str, Any]) -> ToolResult:
        if not await self._gate.cleared(gate_key("dreams", "clean_notes"), arg_bool(args, "confirmed")):
            effect = (
                "This runs Clean notes: Seti takes the phone numbers, email addresses, secrets and "
                "credential paths dreams added out of the memory of every agent still waiting for it, "
                "and out of that memory's history. Values the agents or the user wrote stay. Undo "
                "puts back a removed line with each value named, not the value."
            )
            return ask("dreams", args, effect, "run Clean notes")
        try:
            done = await self._seti.post("/dreams/notes/clean", {})
        except SetiError as e:
            if e.status in (403, 409):
                raise ToolError(f"Clean notes did not run: {e.detail or e.title}", "Not run") from e
            raise
        return ToolResult(_cleaned_line(done), "Cleaned notes")

    async def _undo(self, args: Mapping[str, Any]) -> ToolResult:
        change = args.get("undo")
        if not isinstance(change, int) or isinstance(change, bool):
            raise ToolError("Say which dream change to undo by its id.", "Missing undo")
        if not await self._gate.cleared(gate_key("dreams", "undo", change), arg_bool(args, "confirmed")):
            return ask(
                "dreams",
                args,
                f"This subscribes the agent again to the channel dream change {change} removed, as it was.",
                "undo a dream's change",
            )
        try:
            undone = await self._seti.post(f"/dreams/tidies/{change}/undo", {})
        except SetiError as e:
            if e.status in (404, 409):
                raise ToolError(f"Not undone: {e.detail or e.title}", "Not undone") from e
            raise
        return ToolResult(f"Subscribed it again to {undone.get('label')}.", "Undone")
