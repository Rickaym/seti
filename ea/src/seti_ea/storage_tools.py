"""What agents' folders take on disk, and Clean, which removes one agent's rebuildable folders."""

from collections.abc import Awaitable, Callable, Mapping
from datetime import datetime
from typing import Any
from urllib.parse import quote

from seti_ea.format import ago, and_list, plural, size_words
from seti_ea.gate import Confirmations, ask, gate_key
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import ToolError, ToolResult, arg_bool, arg_str, dicts, title_of

SHOWN = 5
ROOT_SOFT_QUOTA_GB = 25
TREE_SHOWN = 20
REFUSALS = (400, 403, 404, 409)

STORAGE_ARGS: dict[str, Any] = {
    "storage": {
        "type": "boolean",
        "description": "true for the disk Seti's folders take instead: each agent's size and what Clean "
        "would free, the orphan folders no agent owns, free disk space and the automatic clean.",
    },
    "agent": {
        "type": "string",
        "description": "An agent's title as the user said it, to read its folders as a tree with sizes.",
    },
    "path": {
        "type": "string",
        "description": "With agent: one folder of its tree as Root label/sub/folder, such as "
        "Workspace/notes; leave out for the top of every root.",
    },
}

BACKUP_FOLDER_ARG: dict[str, Any] = {
    "backup_folder": {
        "type": "string",
        "description": "An absolute folder path: instead, the folder Seti writes its encrypted database "
        "backups to from the next run, best on another disk. Backups already made stay where they are.",
    },
}

CLEAN_ARG: dict[str, Any] = {
    "clean_agent": {
        "type": "string",
        "description": "An agent's title: instead of archiving, remove that agent's rebuildable folders "
        "(dependencies, build output, caches) to free disk. Never source or what git tracks.",
    },
}


def _dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def size_phrase(size: Any) -> str:
    """A measured size, at least when the walk has not ended; or that it is not measured yet."""
    if not isinstance(size, dict):
        return "not measured yet"
    words = size_words(size.get("bytes"))
    return f"at least {words}" if size.get("capped") else words


_HOLDS = {"data": "Seti's data", "work": "the agents' work", "postgres": "PostgreSQL"}
_LEVELS = {"warning": " It is filling up.", "failure": " It is nearly full."}
_DAYS_SHOWN = 30


def disk_line(disk: Mapping[str, Any]) -> str:
    """One disk Seti depends on: what it holds, its free space, its trend and its level."""
    holds = and_list([_HOLDS.get(str(hold), str(hold)) for hold in disk.get("holds") or []])
    line = (
        f"The disk holding {holds} has {size_words(disk.get('free_bytes'))} free of "
        f"{size_words(disk.get('total_bytes'))}"
    )
    loss = disk.get("loss_per_day")
    days = disk.get("days_left")
    if isinstance(loss, (int, float)):
        line += f", losing about {size_words(int(loss))} a day"
        if isinstance(days, (int, float)) and days <= _DAYS_SHOWN:
            line += "; full within a day" if days < 1 else f"; full in about {plural(round(days), 'day')}"
    return f"{line}.{_docker_share(disk)}{_LEVELS.get(str(disk.get('level')), '')}"


def backup_line(backup: Mapping[str, Any], now: datetime) -> str:
    """The backup line of health: the last good backup, its age and size, and what to check."""
    if backup.get("level") == "off":
        return "Backups are off: Seti takes none until SETI_BACKUP_PUBLIC_KEY is set in seti.env."
    good = _dict(backup.get("last_good"))
    folder = str(backup.get("folder") or "")
    if good:
        text = (
            f"The last good backup was {ago(good.get('at'), now)}, {size_words(good.get('bytes'))} "
            f"in {good.get('folder')}."
        )
    else:
        text = "No backup yet."
    if good.get("folder") != folder:
        text += f" Backups go to {folder}."
    reasons = [str(reason) for reason in backup.get("reasons") or []]
    if reasons:
        text += f" To check: {'; '.join(reasons)}."
    return text


def floor_lines(floor: Mapping[str, Any]) -> list[str]:
    """Seti's disk floor and how far the nearest disk is from it, the agents waiting for space
    and the database reserve."""
    lines: list[str] = []
    disk = _dict(floor.get("disk"))
    if disk:
        holds = and_list([_HOLDS.get(str(hold), str(hold)) for hold in disk.get("holds") or []])
        free = size_words(disk.get("free_bytes"))
        under = size_words(disk.get("floor_bytes"))
        if floor.get("under"):
            lines.append(
                f"The disk holding {holds} is under Seti's floor: {free} free, floor {under}. Seti starts "
                "no new turn, agent, clone, worktree, dream or index job until it is back over "
                f"{size_words(disk.get('clear_bytes'))}; running turns go on."
            )
        else:
            lines.append(f"Seti's disk floor is {under} on the disk holding {holds}, which has {free} free.")
    waiting = [title_of(agent) for agent in dicts(floor.get("waiting"))]
    if waiting:
        lines.append(
            f"{plural(len(waiting), 'agent waits', 'agents wait')} for disk space and "
            f"{'continues by itself' if len(waiting) == 1 else 'continue by themselves'} once it is back: "
            f"{and_list(waiting)}."
        )
    reserve = _dict(floor.get("reserve"))
    why = str(reserve.get("why") or "")
    if reserve.get("state") == "kept":
        lines.append(
            f"Seti keeps a {size_words(reserve.get('bytes'))} reserve beside PostgreSQL's data and deletes "
            "it if that disk runs out."
        )
    elif reserve.get("state") == "released":
        lines.append(
            f"The database reserve is not in place: {why}. Seti makes it again once the disk has room."
        )
    elif why:
        lines.append(f"Seti keeps no database reserve: {why}.")
    return lines


def memory_floor_lines(memory: Mapping[str, Any]) -> list[str]:
    """Seti's memory floor, how far available memory is from it and the agents whose turn waits
    for it, as health shows them."""
    if not memory:
        return []
    available = memory.get("available_bytes")
    if available is None:
        return ["Seti cannot read this machine's available memory, so turns start without the memory floor."]
    free = size_words(available)
    needs = size_words(memory.get("clear_bytes"))
    if memory.get("under"):
        lines = [
            f"Available memory is under Seti's floor: {free} free, needs {needs}. New turns wait and "
            "start by themselves once it is back; running turns go on."
        ]
    else:
        lines = [f"Seti's memory floor is {size_words(memory.get('floor_bytes'))}; {free} is available."]
    waiting = [title_of(agent) for agent in dicts(memory.get("waiting"))]
    if waiting:
        lines.append(
            f"{plural(len(waiting), 'agent waits', 'agents wait')} for memory and "
            f"{'continues by itself' if len(waiting) == 1 else 'continue by themselves'}, the user's "
            f"turns first: {and_list(waiting)}."
        )
    return lines


_DOCKER_SHARE = 0.2


def _docker_share(disk: Mapping[str, Any]) -> str:
    """Names Docker when it takes a large share of the disk's used space, as the Storage page does."""
    docker = disk.get("docker_bytes")
    used = int(disk.get("total_bytes") or 0) - int(disk.get("free_bytes") or 0)
    if not isinstance(docker, int) or used <= 0 or docker < used * _DOCKER_SHARE:
        return ""
    return f" Docker holds {size_words(docker)} of it."


def docker_line(docker: Mapping[str, Any], now: datetime) -> str:
    """Docker's disk use by kind, and what only the user's prune frees."""
    parts = [
        ("images", "images"),
        ("build cache", "build_cache"),
        ("containers", "containers"),
        ("volumes", "volumes"),
    ]
    named = ", ".join(f"{label} {size_words(_dict(docker.get(key)).get('bytes'))}" for label, key in parts)
    where = "" if docker.get("disk_path") else " on a disk Seti does not watch"
    built = sum(1 for image in dicts(docker.get("unused_images")) if image.get("built_here"))
    lost = (
        f" {plural(built, 'image it removes was', 'images it removes were')} built here and cannot "
        "be downloaded again."
        if built
        else ""
    )
    return (
        f"Docker takes {size_words(docker.get('total_bytes'))}{where}: {named}, measured "
        f"{ago(docker.get('measured_at'), now)}. Pruning its unused images and build cache would free "
        f"{size_words(docker.get('prunable_bytes'))}; only the user prunes, in Settings, Storage.{lost}"
    )


def _git_words(git: Any) -> str:
    if not isinstance(git, dict):
        return ""
    branch = git.get("branch") or "a detached HEAD"
    dirty = int(git.get("dirty") or 0)
    parts = [f"git on {branch}"]
    if dirty:
        parts.append(f"{plural(dirty, 'changed file')}")
    if git.get("ahead"):
        parts.append(f"{git.get('ahead')} ahead")
    if git.get("behind"):
        parts.append(f"{git.get('behind')} behind")
    return ", " + ", ".join(parts)


def entry_line(entry: Mapping[str, Any]) -> str:
    """One tree entry: a folder with its size, files, rebuildable mark and git badge; a file's size."""
    if entry.get("type") != "dir":
        return f"- {entry.get('name')}: {size_phrase(entry.get('size'))}"
    size = entry.get("size")
    files = f", {plural(int(size.get('files') or 0), 'file')}" if isinstance(size, dict) else ""
    rebuildable = ", rebuildable" if entry.get("rebuildable") else ""
    return f"- {entry.get('name')}/: {size_phrase(size)}{files}{rebuildable}{_git_words(entry.get('git'))}"


def _rebuildable_words(agent: Mapping[str, Any]) -> str:
    """What of an agent is rebuildable: its root's split when it has one, else what Clean frees."""
    if agent.get("clean_kept_until"):
        return f", its /tmp and caches kept until {agent.get('clean_kept_until')} after its move"
    root = agent.get("root")
    if isinstance(root, dict):
        rebuildable = root.get("rebuildable_bytes")
        size = _dict(root.get("size")).get("bytes")
        if not isinstance(rebuildable, int) or not isinstance(size, int):
            return ", its root not measured yet"
        kept = size_words(max(0, size - rebuildable))
        return f", {size_words(rebuildable)} of it rebuildable and {kept} to keep"
    rebuildable = agent.get("rebuildable_bytes")
    return f", {size_words(rebuildable)} rebuildable" if isinstance(rebuildable, int) else ""


def _biggest_words(root: Mapping[str, Any]) -> str:
    folders = dicts(root.get("biggest"))
    return and_list([f"{f.get('path')} ({size_words(f.get('bytes'))})" for f in folders])


def _nightly_line(data: Mapping[str, Any]) -> str:
    """What Storage's nightly clean freed this week, in total and for the agents it freed most in."""
    freed = sorted(
        (a for a in dicts(data.get("agents")) if a.get("nightly_freed_week_bytes")),
        key=lambda a: -int(a.get("nightly_freed_week_bytes") or 0),
    )
    named = ", ".join(f"{title_of(a)} {size_words(a.get('nightly_freed_week_bytes'))}" for a in freed[:SHOWN])
    most = f": {named}" if named else ""
    return f"The nightly clean freed {size_words(data.get('nightly_freed_week_bytes'))} this week{most}."


def _nightly_switch_line(schedule: Mapping[str, Any], agents: list[dict[str, Any]]) -> str:
    """Whether the nightly clean runs, and the agents it leaves out, by their own switch or workspace."""
    if not schedule.get("nightly"):
        return "The nightly clean is off; only the user turns it on."
    out = [
        f"{title_of(a)}{' (with its workspace)' if a.get('nightly_out') == 'workspace' else ''}"
        for a in agents
        if a.get("nightly_out")
    ]
    left = f" It leaves out {', '.join(out)}; only the user changes that." if out else ""
    return f"The nightly clean runs between 01:00 and 05:00.{left}"


def _over_quota_line(agents: list[dict[str, Any]]) -> str:
    """The agents whose root is over the soft quota, each with its biggest folders; empty when none."""
    over = [a for a in agents if _dict(a.get("root")).get("over_quota")]
    if not over:
        return ""
    named = []
    for agent in over:
        biggest = _biggest_words(_dict(agent.get("root")))
        named.append(f"{title_of(agent)}, biggest {biggest}" if biggest else title_of(agent))
    return (
        f"Over the {ROOT_SOFT_QUOTA_GB} GB soft quota per agent root: {'; '.join(named)}. "
        "Each is told at its next turn; nothing stops it."
    )


def _stale_clones_line(agents: list[dict[str, Any]]) -> str:
    """Agents keeping week-old clones only they can clear, with a few of each; empty when none."""
    keeping = sorted(
        (a for a in agents if a.get("stale_clone_count")),
        key=lambda a: -int(a.get("stale_clone_count") or 0),
    )
    if not keeping:
        return ""
    named = []
    for agent in keeping[:SHOWN]:
        clones = dicts(agent.get("stale_clones"))[:3]
        such = and_list([f"{c.get('path')} ({c.get('kept')})" for c in clones])
        named.append(f"{title_of(agent)} {agent.get('stale_clone_count')}, such as {such}")
    more = f"; and {len(keeping) - SHOWN} more agents" if len(keeping) > SHOWN else ""
    return (
        f"Clones older than a week only their agent can clear: {'; '.join(named)}{more}. "
        "Each agent reads its own list; the nightly clean leaves them."
    )


class StorageTools:
    """Reads of the Storage page and an agent's tree, and Clean on one agent after the user's yes."""

    def __init__(
        self,
        seti: SetiClient,
        confirmations: Confirmations,
        now: Callable[[], datetime],
        resolve_task: Callable[[str], Awaitable[dict[str, Any]]],
    ) -> None:
        self._seti = seti
        self._gate = confirmations
        self._now = now
        self._resolve_task = resolve_task

    async def usage(self, args: Mapping[str, Any]) -> ToolResult | None:
        """The storage overview or one agent's tree when args ask for one; else None."""
        if arg_str(args, "agent", required=False):
            return await self._tree(args)
        if arg_bool(args, "storage"):
            return await self._overview()
        return None

    async def _overview(self) -> ToolResult:
        data = _dict(await self._seti.get("/storage"))
        trash = (
            f", {size_words(data.get('trash_bytes'))} of it in the trash" if data.get("trash_bytes") else ""
        )
        lines = [
            f"Agents' folders and orphans take {'at least ' if data.get('total_capped') else ''}"
            f"{size_words(data.get('total_bytes'))}{trash}; Clean could free "
            f"{size_words(data.get('rebuildable_bytes'))} of rebuildable folders."
        ]
        if data.get("nightly_freed_week_bytes"):
            lines.append(_nightly_line(data))
        health = _dict(data.get("health"))
        lines.extend(disk_line(disk) for disk in dicts(health.get("disks")))
        lines.extend(floor_lines(_dict(health.get("floor"))))
        docker = data.get("docker")
        if isinstance(docker, dict):
            lines.append(docker_line(docker, self._now()))
        paused = [str(job) for job in health.get("paused") or []]
        if paused:
            lines.append(f"Seti paused {and_list(paused)} until a disk has room again.")
        lines.append(self._agents_line(dicts(data.get("agents"))))
        over = _over_quota_line(dicts(data.get("agents")))
        if over:
            lines.append(over)
        stale = _stale_clones_line(dicts(data.get("agents")))
        if stale:
            lines.append(stale)
        lines.append(self._orphans_line(dicts(data.get("orphans"))))
        removal = data.get("removal")
        if isinstance(removal, dict) and removal.get("finished_at") is None:
            lines.append(self._removal_line(removal))
        lines.append(self._schedule_line(_dict(data.get("schedule"))))
        lines.append(_nightly_switch_line(_dict(data.get("schedule")), dicts(data.get("agents"))))
        lines.append(await self.backup_line())
        if data.get("measuring"):
            lines.append("Some sizes are still being measured; ask again shortly for the rest.")
        return ToolResult("\n".join(lines), "Read storage")

    async def backup_line(self) -> str:
        """The backup line as health shows it now."""
        return backup_line(_dict(await self._seti.get("/storage/backup")), self._now())

    async def set_backup_folder(self, args: Mapping[str, Any]) -> ToolResult:
        """Points the next backups at another folder after the user's yes."""
        folder = arg_str(args, "backup_folder").strip()
        current = str(_dict(await self._seti.get("/storage/backup")).get("folder") or "")
        if folder == current:
            raise ToolError(f"Backups already go to {folder}.", "Nothing to change")
        if not await self._gate.cleared(
            gate_key("set_auto_archive", {"backup_folder": folder}), arg_bool(args, "confirmed")
        ):
            effect = (
                f"Backups go to {folder} from the next run instead of {current}. Seti makes the folder "
                "if it is missing; backups already made stay where they are."
            )
            return ask("set_auto_archive", args, effect, "change the backup folder")
        try:
            saved = _dict(await self._seti.put("/storage/backup", {"folder": folder}))
        except SetiError as e:
            if e.status in REFUSALS:
                raise ToolError(f"Seti did not change it: {e.detail or e.title}", "Not changed") from e
            raise
        text = f"Backups go to {saved.get('folder')} from the next run."
        if saved.get("same_disk"):
            text += " That folder is on the same disk as the data, so a disk failure would take both."
        return ToolResult(text, "Changed the backup folder")

    def _agents_line(self, agents: list[dict[str, Any]]) -> str:
        if not agents:
            return "No agent has folders on disk."
        named = []
        for agent in agents[:SHOWN]:
            free = _rebuildable_words(agent)
            clones = sum(1 for folder in dicts(agent.get("folders")) if folder.get("kind") == "clone")
            made = f", {plural(clones, 'clone')} it made" if clones else ""
            named.append(
                f"{title_of(agent)} {size_phrase(agent.get('size'))}{free}{made} ({agent.get('state')}, "
                f"last active {ago(agent.get('last_activity'), self._now())})"
            )
        more = f"; and {len(agents) - SHOWN} smaller" if len(agents) > SHOWN else ""
        return f"Largest agents: {'; '.join(named)}{more}."

    @staticmethod
    def _orphans_line(orphans: list[dict[str, Any]]) -> str:
        if not orphans:
            return "No orphan folders: every folder in Seti's roots belongs to an agent."
        total = sum(int(_dict(o.get("size")).get("bytes") or 0) for o in orphans)
        kept = [o for o in orphans if o.get("kept")]
        text = f"{plural(len(orphans), 'orphan folder')} no agent owns, {size_words(total)} in all."
        if kept:
            first = kept[0]
            text += (
                f" {plural(len(kept), 'of them stays', 'of them stay')} when orphans are removed, such as "
                f"{first.get('path')} because {first.get('kept')}."
            )
        return f"{text} Only the user removes orphans, in Settings, Storage."

    @staticmethod
    def _removal_line(removal: Mapping[str, Any]) -> str:
        stayed = len(removal.get("refused") or [])
        kept = f", {stayed} stayed" if stayed else ""
        return (
            f"The user is removing {plural(int(removal.get('total') or 0), 'orphan')}: "
            f"{removal.get('done')} done, {size_words(removal.get('freed_bytes'))} freed so far{kept}."
        )

    @staticmethod
    def _schedule_line(schedule: Mapping[str, Any]) -> str:
        if not schedule.get("enabled"):
            return "The automatic clean is off; only the user turns it on."
        days = plural(int(schedule.get("idle_days") or 0), "day")
        text = f"The automatic clean is on, for agents idle {days} or more"
        if schedule.get("last_run_at"):
            text += f"; its last run freed {size_words(schedule.get('last_freed_bytes'))}"
        return f"{text}."

    async def _root_of(self, base: str, ref: str) -> tuple[dict[str, Any], str] | None:
        """The root a Label/path ref names and the path inside it; None for every root's top."""
        if not ref:
            return None
        roots = dicts(await self._seti.get(f"{base}/roots"))
        for root in sorted(roots, key=lambda r: -len(str(r.get("label")))):
            label = str(root.get("label"))
            if ref == label or ref.startswith(f"{label}/"):
                return root, ref.removeprefix(label).strip("/")
        names = and_list([str(r.get("label")) for r in roots if r.get("exists")])
        raise ToolError(f"No root of that agent is called that; its roots: {names}.", "No such folder")

    async def _listing(self, base: str, root: Mapping[str, Any], path: str) -> list[str]:
        try:
            data = _dict(await self._seti.get(f"{base}/tree", {"root": str(root.get("id")), "path": path}))
        except SetiError as e:
            if e.status in REFUSALS:
                raise ToolError(f"Seti did not open it: {e.detail or e.title}", "Not read") from e
            raise
        where = f"{root.get('label')}/{path}".rstrip("/")
        entries = dicts(data.get("entries"))
        lines = [f"{where}: {size_phrase(data.get('size'))}, {plural(len(entries), 'entry', 'entries')}."]
        lines.extend(entry_line(entry) for entry in entries[:TREE_SHOWN])
        if len(entries) > TREE_SHOWN:
            lines.append(f"And {len(entries) - TREE_SHOWN} more not listed.")
        if data.get("measuring"):
            lines.append("Some sizes are still being measured; ask again shortly.")
        return lines

    async def _tree(self, args: Mapping[str, Any]) -> ToolResult:
        task = await self._resolve_task(arg_str(args, "agent"))
        base = f"/tasks/{quote(str(task.get('id')), safe='')}/files"
        chosen = await self._root_of(base, arg_str(args, "path", required=False).strip("/"))
        lines = [f"Folders of {title_of(task)}:"]
        if chosen is None:
            for root in dicts(await self._seti.get(f"{base}/roots")):
                if root.get("exists"):
                    lines.extend(await self._listing(base, root, ""))
        else:
            lines.extend(await self._listing(base, chosen[0], chosen[1]))
        return ToolResult("\n".join(lines), f"Read the folders of {title_of(task)}"[:70])

    async def clean(self, args: Mapping[str, Any]) -> ToolResult:
        """Removes one agent's rebuildable folders, as the plan names them, after the user's yes."""
        task = await self._resolve_task(arg_str(args, "clean_agent"))
        path = f"/storage/agents/{quote(str(task.get('id')), safe='')}/clean"
        plan = _dict(await self._seti.get(path))
        if plan.get("refused"):
            raise ToolError(f"Not cleaned: {plan.get('refused')}.", "Not cleaned")
        targets = dicts(plan.get("targets"))
        if not targets:
            raise ToolError(f"{title_of(task)} has no rebuildable folder to clean.", "Nothing to clean")
        dirs = [str(t.get("dir")) for t in targets]
        if not await self._gate.cleared(
            gate_key("run_archive_sweep", {"clean_agent": task.get("id"), "dirs": dirs}),
            arg_bool(args, "confirmed"),
        ):
            return ask(
                "run_archive_sweep", args, self._effect(task, plan, targets), "clean rebuildable folders"
            )
        try:
            result = _dict(await self._seti.post(path, {"dirs": dirs, "confirm": True}))
        except SetiError as e:
            if e.status in REFUSALS:
                raise ToolError(f"Seti did not do it: {e.detail or e.title}", "Not cleaned") from e
            raise
        removed = dicts(result.get("removed"))
        refused = dicts(result.get("refused"))
        text = (
            f"Cleaned {plural(len(removed), 'rebuildable folder')} of {title_of(task)}, freeing "
            f"{size_words(result.get('freed_bytes'))}."
        )
        if refused:
            first = refused[0]
            text += (
                f" Kept {plural(len(refused), 'folder')}: {first.get('path')} because {first.get('reason')}."
            )
        return ToolResult(text, f"Cleaned {title_of(task)}"[:70])

    @staticmethod
    def _effect(task: Mapping[str, Any], plan: Mapping[str, Any], targets: list[dict[str, Any]]) -> str:
        names = [str(t.get("path")) for t in targets[:SHOWN]]
        more = f" and {len(targets) - SHOWN} more" if len(targets) > SHOWN else ""
        measuring = (
            " Some sizes are still being measured, so it may free more." if plan.get("measuring") else ""
        )
        return (
            f"This removes {plural(len(targets), 'rebuildable folder')} of {title_of(task)}, freeing about "
            f"{size_words(plan.get('bytes'))}: {and_list(names)}{more}. They hold dependencies, build "
            "output and caches that a reinstall or build makes again; source and anything git tracks "
            f"stay.{measuring}"
        )
