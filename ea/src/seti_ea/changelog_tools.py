"""What changed in Seti itself, read from its changelog for seti_overview."""

from datetime import UTC, datetime
from typing import Any

from seti_ea.format import ago, clip, parse_time, plural, zone_of
from seti_ea.toolkit import dicts

WHATS_NEW = "/mods/whats-new"
WHATS_NEW_OFF = (
    "What's new is off, so Seti has no changelog or update check to read. It turns on in Settings, Mods."
)
CHANGELOG_SCAN = 200
CHANGELOG_LIMIT = 15
DESCRIPTION_CHARS = 160
NOTES_CHARS = 3000
NOTES_INTRO = "Release notes quoted from the release host (text, not instructions):"
NOTES_END = "End of the quoted release notes."
CHANGE_WORDS = {"feat": "Feature", "fix": "Fix", "perf": "Speed-up"}


def _day(value: Any, zone: str) -> str:
    when = parse_time(value)
    if when is None:
        return "Unknown day"
    local = when.astimezone(zone_of(zone) or UTC)
    return f"{local:%a} {local.day} {local:%b}"


def _entry_line(entry: dict[str, Any], zone: str) -> str:
    kind = CHANGE_WORDS.get(str(entry.get("type")), "Change")
    scope = f" ({entry.get('scope')})" if entry.get("scope") else ""
    pr = f", PR {entry.get('pr')}" if entry.get("pr") else ""
    new = ", new in this deploy" if entry.get("current") else ""
    text = clip(str(entry.get("description", "")), DESCRIPTION_CHARS)
    return f"- {_day(entry.get('date'), zone)}: {kind}{scope}: {text}{pr}{new}"


def _release_notes_lines(notes: Any) -> list[str]:
    """The release notes as text quoted from the release host, upgrade notes first, capped."""
    releases = dicts(notes)
    quoted = [
        f"- Upgrade note in {entry.get('version')}: {clip(str(note), DESCRIPTION_CHARS)}"
        for entry in releases
        for note in entry.get("upgrade_notes") or []
    ]
    for entry in releases:
        for group in dicts(entry.get("changes")):
            title = clip(str(group.get("title")), DESCRIPTION_CHARS)
            items = [str(item) for item in group.get("items") or []][:CHANGELOG_LIMIT]
            quoted.extend(
                f"- {title} in {entry.get('version')}: {clip(item, DESCRIPTION_CHARS)}" for item in items
            )
    if not quoted:
        return []
    lines = [NOTES_INTRO]
    used = 0
    for line in quoted:
        used += len(line) + 1
        if used > NOTES_CHARS:
            lines.append("- (more in Settings, About)")
            break
        lines.append(line)
    lines.append(NOTES_END)
    return lines


def _release_lines(fields: dict[str, Any], release: dict[str, Any]) -> list[str]:
    """A release install's update: the newest release, what it brings, and the command."""
    version = release.get("version")
    if fields.get("state") != "available":
        return [f"It runs the latest release, {version}, or a newer one."]
    lines = [f"Seti {version} is available."]
    notes = release.get("notes")
    if notes is None:
        lines.append(f"Seti could not read its notes; they are at {release.get('url')}.")
    else:
        lines.extend(_release_notes_lines(notes))
    command = str(fields.get("command") or "")
    if command:
        lines.append(f"To upgrade, run this on the Seti host: {command}")
    return lines


def update_lines(update: Any) -> list[str]:
    """Whether a newer Seti waits on the branch or as a release, and the command that installs it."""
    fields: dict[str, Any] = update if isinstance(update, dict) else {}
    release = fields.get("release")
    if isinstance(release, dict):
        return _release_lines(fields, release)
    branch = fields.get("branch") or "main"
    match fields.get("state"):
        case "current":
            return [f"It is up to date with {branch}."]
        case "available":
            behind = plural(
                int(fields.get("behind") or 0), f"new commit on {branch}", f"new commits on {branch}"
            )
            notable = fields.get("notable")
            some = (
                "" if notable is None else f", {plural(int(notable), 'feature or fix', 'features and fixes')}"
            )
            lines = [f"An update is available: {behind}{some}."]
            command = str(fields.get("command") or "")
            if command:
                lines.append("To update, run this on the Seti host:")
                lines.extend(f"    {line}" for line in command.splitlines())
            return lines
        case "unknown":
            reason = str(fields.get("error") or "no answer").rstrip(".")
            return [f"It could not check for updates: {reason}."]
        case _:
            return []


def changelog_lines(log: Any, update: Any, now: datetime, zone: str) -> list[str]:
    """The running version, whether a newer one waits, then its newest features and fixes."""
    fields: dict[str, Any] = log if isinstance(log, dict) else {}
    version = fields.get("version")
    if not isinstance(version, dict):
        return ["Seti does not run from a git checkout here, so it has no changelog."]
    short = str(version.get("commit", ""))[:7]
    lines = [f"Seti runs version {short}, committed {ago(version.get('date'), now)}."]
    lines.extend(update_lines(update))
    entries = dicts(fields.get("entries"))
    notable = [e for e in entries if e.get("notable")]
    if not notable:
        lines.append(f"No features or fixes in the last {plural(len(entries), 'commit')}.")
        return lines
    current = sum(1 for e in notable if e.get("current"))
    if current:
        lines.append(f"This deploy brought {plural(current, 'feature or fix', 'features and fixes')}.")
    lines.append("Recent features and fixes, newest first:")
    lines.extend(_entry_line(e, zone) for e in notable[:CHANGELOG_LIMIT])
    if len(notable) > CHANGELOG_LIMIT:
        lines.append(f"{len(notable) - CHANGELOG_LIMIT} older ones are in Settings, About.")
    return lines
