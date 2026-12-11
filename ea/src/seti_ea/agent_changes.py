"""What an agent changed in each repository it works in against that repository's base branch."""

from collections.abc import Mapping
from typing import Any

from seti_ea.format import plural
from seti_ea.question_tools import DATA_NOTE, data
from seti_ea.seti import SetiClient, SetiError
from seti_ea.toolkit import ToolResult, dicts, title_of

CLONES_SHOWN = 5
CHANGES_SHOWN = 30
MARKS = {"added": "added", "modified": "changed", "deleted": "deleted", "renamed": "renamed"}

CHANGES_ARG = {
    "type": "boolean",
    "description": "Instead, what it changed in each repository it works in against that "
    "repository's base branch: each changed file with lines added and removed.",
}


def _count(value: object) -> str:
    return str(value) if isinstance(value, int) else "?"


def _file_line(change: Mapping[str, Any]) -> str:
    path = data(change.get("path"), "the agent", 200)
    old = change.get("old_path")
    moved = f" from {data(old, 'the agent', 200)}" if isinstance(old, str) else ""
    mark = MARKS.get(str(change.get("status")), "changed")
    return f"- {path} {mark}{moved}, +{_count(change.get('added'))} -{_count(change.get('removed'))}"


def _clone_lines(label: str, changes: Mapping[str, Any]) -> list[str]:
    branch = changes.get("branch")
    on = f" on {data(branch, 'git', 120)}" if isinstance(branch, str) else ""
    base = changes.get("base")
    against = f"against {data(base, 'git', 120)}" if isinstance(base, str) else "against its last commit"
    files = dicts(changes.get("files"))
    name = data(label, "the agent", 120)
    if not files:
        return [f"{name}{on} has no changes {against}."]
    total = f"+{changes.get('added', 0)} -{changes.get('removed', 0)}"
    lines = [f"{name}{on}, {against}: {plural(len(files), 'file')} changed, {total}."]
    lines += [_file_line(change) for change in files[:CHANGES_SHOWN]]
    if len(files) > CHANGES_SHOWN or changes.get("truncated"):
        lines.append("More files changed than this lists; the Diff tab shows them all.")
    return lines


async def agent_changes(seti: SetiClient, task: Mapping[str, Any]) -> ToolResult:
    """Each repository's changed files against its base, the first few repositories."""
    path = f"/tasks/{task.get('id')}/changes"
    title = title_of(task)
    first = await seti.get(path)
    clones = dicts(first.get("clones")) if isinstance(first, dict) else []
    if not clones:
        return ToolResult(f"{title} works in no repository.", f"No repository of {title}")
    lines = [f"What {title} changed in {plural(len(clones), 'repository', 'repositories')}:"]
    for at, clone in enumerate(clones[:CLONES_SHOWN]):
        try:
            found = first if at == 0 else await seti.get(path, {"clone": str(clone.get("id"))})
        except SetiError as e:
            lines.append(f"Seti could not read {data(clone.get('label'))}: {e.detail or e.title}")
            continue
        changes = found.get("changes") if isinstance(found, dict) else None
        if isinstance(changes, dict):
            lines += _clone_lines(str(clone.get("label")), changes)
    if len(clones) > CLONES_SHOWN:
        lines.append(f"It works in {len(clones) - CLONES_SHOWN} more; the Diff tab shows them.")
    lines.append(DATA_NOTE)
    return ToolResult("\n".join(lines), f"Read what {title} changed")
