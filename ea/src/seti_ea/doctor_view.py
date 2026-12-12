"""The install's doctor checks, for seti_overview: what is missing and every check by section."""

from typing import Any

from seti_ea.format import clip, plural
from seti_ea.toolkit import dicts

PLACES = {
    "runtimes": "Settings, Runtimes",
    "signin": "Settings, Sign-in",
    "notifications": "Settings, Notifications",
    "storage": "Settings, Storage",
    "sandbox": "Settings, Sandbox",
    "start": "the start page",
    "doctor": "the Doctor list under Status",
}


def _item(item: dict[str, Any]) -> str:
    where = PLACES.get(str(item.get("place")), "Seti")
    reason = clip(str(item.get("reason", "")), 200)
    return f"{item.get('label')} ({item.get('state')}): {reason}; fixed in {where}"


def setup_line(report: Any) -> str:
    """One line for the overview: what the install still needs, or that nothing is missing."""
    missing = dicts(report.get("missing")) if isinstance(report, dict) else []
    if not missing:
        return "Setup: nothing missing."
    shown = "; ".join(_item(item) for item in missing[:6])
    return f"Setup: {plural(len(missing), 'thing')} missing. {shown}."


def doctor_lines(report: Any) -> list[str]:
    """What is missing, then every check by section with its state and fix, as seti doctor prints."""
    if not isinstance(report, dict):
        return ["The doctor's report is unavailable."]
    lines = [setup_line(report), f"Host checks ran at {report.get('checked_at')}."]
    section = ""
    for check in dicts(report.get("checks")):
        if check.get("section") != section:
            section = str(check.get("section"))
            lines.append(f"{section}:")
        fix = check.get("fix")
        tail = f" Fix: {fix}" if isinstance(fix, str) and fix else ""
        lines.append(f"  {check.get('state')}: {check.get('label')}.{tail}")
    return lines
