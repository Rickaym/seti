import json
from typing import Any

import httpx
import pytest
from fakes import NOW, PACK_TRIAGE, TASK_LOGOUT, FakeSeti, err, ok

from seti_ea.announce import ToolCall, action_line
from seti_ea.memory_tools import COMPACT_DEFAULTS
from seti_ea.prompt import SYSTEM_PROMPT
from seti_ea.seti import SetiClient
from seti_ea.settings_tools import SETTINGS_SPECS, SETTINGS_WRITES, offered_words
from seti_ea.toolkit import ToolResult
from seti_ea.tools import EaTools

HOOK = "h" * 24
MEMORY_DEFAULTS = {"high_mb": 6144, "max_mb": 6144, "swap_max_mb": 1024}
CPU_DEFAULTS = {"quota_percent": 300}
SENTRY_HOOK = "s" * 24
SECRET_WORD = "whsec_"


def subscription(sub_id: int, channel_id: str, target: str, **extra: Any) -> dict[str, Any]:
    return {
        "id": sub_id,
        "channel_id": channel_id,
        "target": target,
        "task_id": None,
        "task_title": None,
        "task_archived": False,
        "events": None,
        **extra,
    }


def source(source_id: str, label: str, signature: str, secret: str, setup: str) -> dict[str, Any]:
    mod = source_id.split(".")[0] if "." in source_id else None
    return {
        "id": source_id,
        "mod": mod,
        "label": label,
        "description": "",
        "signature": signature,
        "secret": secret,
        "kinds": [],
        "setup": setup,
    }


GITHUB = "github-webhooks.github"
SENTRY = "sentry-webhooks.sentry"
SOURCES = [
    source(
        "generic",
        "Generic",
        "X-Seti-Signature",
        "generated",
        "The sender signs with X-Seti-Signature: sha256= and the hex HMAC-SHA256 of the body; a sender "
        "that cannot sign sends Authorization: Bearer and the secret instead.",
    ),
    source(GITHUB, "GitHub", "X-Hub-Signature-256", "generated", "GitHub signs with X-Hub-Signature-256."),
    source(SENTRY, "Sentry", "Sentry-Hook-Signature", "sender", "Sentry signs with Sentry-Hook-Signature."),
]
ALIASES = {"github": GITHUB, "sentry": SENTRY}


def channel(channel_id: str, name: str, preset: str, **extra: Any) -> dict[str, Any]:
    return {
        "id": channel_id,
        "name": name,
        "preset": preset,
        "sender": next(s for s in SOURCES if s["id"] == preset),
        "unavailable": None,
        "subscriptions": [subscription(1, channel_id, "ea")],
        "path": f"/hooks/{channel_id}",
        "public_url": f"https://seti.example.com/hooks/{channel_id}",
        "mapping": {},
        "created_at": "2026-09-26T12:00:00.000Z",
        "updated_at": "2026-09-26T12:00:00.000Z",
        "secret_rotated_at": None,
        "secret_pending": None,
        "recent": [],
        "deliveries": [],
        **extra,
    }


class SettingsFake(FakeSeti):
    """FakeSeti plus the settings routes, recording every request the same way."""

    def __init__(self) -> None:
        super().__init__()
        self.channels = [
            channel(
                HOOK,
                "Uptime",
                "generic",
                recent=[
                    {"title": "api down", "severity": "critical", "created_at": "2026-09-27T11:40:00.000Z"}
                ],
                deliveries=[
                    {
                        "status": "rejected",
                        "reason": "signature mismatch",
                        "received_at": "2026-09-27T11:50:00.000Z",
                    }
                ],
            )
        ]
        self.mods_off: set[str] = set()
        self.archive = {"enabled": True, "days": 3, "updated_at": None}
        self.unseen: list[dict[str, Any]] = []
        self.clean_plan: dict[str, Any] = dict(CLEAN_PLAN)
        self.storage: dict[str, Any] = dict(STORAGE)
        self.backup: dict[str, Any] = dict(BACKUP)
        self.revisions: dict[tuple[str, str], list[dict[str, Any]]] = {}
        self.dreams: list[dict[str, Any]] = []
        self.tidies: list[dict[str, Any]] = []
        self.trash: list[dict[str, Any]] = []
        self.dreams_off: dict[str, list[str]] = {"tasks": [], "workspaces": []}
        self.dream_log: dict[str, Any] = {"days": 30, "nights": [], "totals": {"dreams": 0}}
        self.friction: dict[str, Any] = {"days": 14, "built_at": None, "dates": [], "fleet": [], "agents": []}
        self.friction_asked: list[dict[str, str]] = []
        self.dream_settings: dict[str, Any] = {
            "enabled": False,
            "window_start": "01:00",
            "window_end": "05:00",
            "zone": None,
            "model": "sonnet",
            "dream_budget_usd": 1,
            "night_budget_usd": 5,
            "at_once": 1,
        }
        self.memory: dict[str, Any] = {
            "cap": MEMORY_DEFAULTS,
            "defaults": MEMORY_DEFAULTS,
            "enforced": True,
            "updated_at": None,
        }
        self.task_memory: dict[str, dict[str, int]] = {}
        self.cpu: dict[str, Any] = {
            "cap": CPU_DEFAULTS,
            "defaults": CPU_DEFAULTS,
            "enforced": True,
            "updated_at": None,
            "max_percent": 800,
            "weight": 50,
        }
        self.task_cpu: dict[str, dict[str, int | None]] = {}
        self.compact: dict[str, Any] = {"rule": dict(COMPACT_DEFAULTS), "updated_at": None}
        self.task_compact: dict[str, dict[str, Any]] = {}
        self.ea = {
            "wake_enabled": False,
            "wake_phrase": "Hey Seti",
            "keep_awake_seconds": 30,
            "updated_at": None,
        }
        gmail = {**self.capabilities["servers"][1], "name": "claude.ai Gmail", "scope": "claudeai"}
        gmail["transport"] = {"type": "claudeai-proxy", "target": "gmail"}
        self.capabilities["servers"].append(gmail)
        self.sessions = [
            {
                "id": "5e551011-0000-4000-8000-000000000001",
                "title": "Fix flaky login test",
                "cwd": "/home/u/web",
                "git_branch": "fix/flaky",
                "last_modified": "2026-09-27T10:00:00.000Z",
                "repo_slug": "Octocat/web",
                "suggested_pr": {"key": "web#12", "number": 12},
            }
        ]

    def handle(self, request: httpx.Request) -> httpx.Response:
        parts = request.url.path.removeprefix("/api/").split("/")
        body = json.loads(request.content or b"{}")
        if (request.method, request.url.path) in self.fail:
            return super().handle(request)
        handled = self._settings(request.method, parts, body, request.url.params)
        if handled is None:
            return super().handle(request)
        self.requests.append(request)
        return handled

    def _task_memory(self, task_id: str) -> dict[str, Any]:
        own = self.task_memory.get(task_id)
        return {"override": own, "effective": own or self.memory["cap"], "enforced": True}

    def _task_cpu(self, task_id: str) -> dict[str, Any]:
        own = self.task_cpu.get(task_id)
        effective = own or self.cpu["cap"]
        return {"override": own, "effective": effective, "enforced": True, "max_percent": 800}

    def _task_compact(self, task_id: str) -> dict[str, Any]:
        own = self.task_compact.get(task_id)
        return {"override": own, "effective": own or self.compact["rule"]}

    def _channel(self, channel_id: str) -> dict[str, Any] | None:
        return next((c for c in self.channels if c["id"] == channel_id), None)

    def _settings(
        self, method: str, parts: list[str], body: dict[str, Any], params: httpx.QueryParams
    ) -> httpx.Response | None:
        match method, parts:
            case "GET", ["channels"]:
                return ok(self.channels)
            case "GET", ["resources", "memory"]:
                return ok(self.memory)
            case "PUT", ["resources", "memory"]:
                if body["high_mb"] > body["max_mb"]:
                    return err(400, "The soft cap cannot be above the RAM cap")
                self.memory = {**self.memory, "cap": body}
                return ok(self.memory)
            case "GET", ["tasks", task_id, "memory"]:
                return ok(self._task_memory(task_id))
            case "PUT", ["tasks", task_id, "memory"]:
                if body["cap"] is None:
                    self.task_memory.pop(task_id, None)
                else:
                    self.task_memory[task_id] = body["cap"]
                return ok(self._task_memory(task_id))
            case "GET", ["resources", "cpu"]:
                return ok(self.cpu)
            case "PUT", ["resources", "cpu"]:
                if (body["quota_percent"] or 0) > self.cpu["max_percent"]:
                    return err(400, "This host has 8 cores; the cap cannot be above that")
                self.cpu = {**self.cpu, "cap": body}
                return ok(self.cpu)
            case "GET", ["tasks", task_id, "cpu"]:
                return ok(self._task_cpu(task_id))
            case "PUT", ["tasks", task_id, "cpu"]:
                if body["cap"] is None:
                    self.task_cpu.pop(task_id, None)
                else:
                    self.task_cpu[task_id] = body["cap"]
                return ok(self._task_cpu(task_id))
            case "GET", ["compact"]:
                return ok(self.compact)
            case "PUT", ["compact"]:
                if body["threshold_pct"] is not None and body["window_k"] is None:
                    return err(400, "Claude Code applies a percentage only to a window you set")
                self.compact = {"rule": body, "updated_at": "2026-10-20T10:00:00.000Z"}
                return ok(self.compact)
            case "GET", ["tasks", task_id, "compact"]:
                return ok(self._task_compact(task_id))
            case "PUT", ["tasks", task_id, "compact"]:
                if body["rule"] is None:
                    self.task_compact.pop(task_id, None)
                else:
                    self.task_compact[task_id] = body["rule"]
                return ok(self._task_compact(task_id))
            case "GET", ["ea", "channels"]:
                subs = [
                    {**s, "channel_name": c["name"], "preset": c["preset"]}
                    for c in self.channels
                    for s in c["subscriptions"]
                    if s["target"] == "ea"
                ]
                return ok(subs)
            case "GET", ["channels", "sources"]:
                on = [s for s in SOURCES if s["mod"] not in self.mods_off]
                return ok({"webhooks": on, "pollers": []})
            case "POST", ["channels"]:
                preset = str(ALIASES.get(body["preset"], body["preset"]))
                if preset.split(".")[0] in self.mods_off:
                    return err(409, "The mod is off; turn it on in Settings, Mods")
                body["preset"] = preset
                pending = "paste" if preset == SENTRY else "reveal"
                made = channel(SENTRY_HOOK if pending == "paste" else "n" * 24, body["name"], preset)
                made |= {
                    "secret_pending": pending,
                    "mapping": body["mapping"],
                    "subscriptions": made["subscriptions"] if body["subscribe_ea"] else [],
                }
                self.channels.append(made)
                return ok({"channel": made, "secret": None})
            case "POST", ["channels", "pollers"]:
                return ok({"id": "n" * 24, "name": body["name"], "source": "poller"})
            case "POST", ["channels", "reminders"]:
                return ok({"id": "r" * 24, "name": body["name"], "source": "reminder"})
            case "PUT", ["channels", channel_id]:
                found = self._channel(channel_id)
                return ok({**found, **body}) if found else err(404, "No such webhook")
            case "DELETE", ["channels", channel_id]:
                return ok({"id": channel_id})
            case "POST", ["channels", channel_id, "subscriptions"]:
                found = self._channel(channel_id)
                if found is None:
                    return err(404, "No such webhook")
                task = next((t for t in self.tasks if t["id"] == body.get("task_id")), None)
                title = {"task_title": task["title"]} if task else {}
                added = subscription(len(found["subscriptions"]) + 7, channel_id, **body, **title)
                found["subscriptions"].append(added)
                return ok(added)
            case "PUT", ["channels", channel_id, "subscriptions", sub_id, "mode"]:
                found = self._channel(channel_id)
                sub = (
                    next((s for s in found["subscriptions"] if str(s["id"]) == sub_id), None)
                    if found
                    else None
                )
                if sub is None:
                    return err(404, "No such subscription on this channel")
                sub["mode"] = body["mode"]
                return ok(sub)
            case "PUT", ["channels", channel_id, "subscriptions", sub_id, "delivery"]:
                found = next((c for c in self.channels if c["id"] == channel_id), None)
                subs = found["subscriptions"] if found else []
                sub = next((s for s in subs if str(s["id"]) == sub_id), None)
                if sub is None or sub["target"] != "task":
                    return httpx.Response(400, json={"error": {"message": "Only an agent has a delivery"}})
                sub["delivery"] = body["delivery"]
                return ok(sub)
            case "PUT", ["channels", channel_id, "subscriptions", sub_id]:
                found = self._channel(channel_id)
                subs = found["subscriptions"] if found else []
                sub = next((s for s in subs if str(s["id"]) == sub_id), None)
                return ok({**sub, **body}) if sub else err(404, "No such subscription on this channel")
            case "DELETE", ["channels", channel_id, "subscriptions", sub_id]:
                return ok({"id": int(sub_id)})
            case "POST", ["channels", channel_id, "test"]:
                found = self._channel(channel_id)
                accepted = {
                    "status": "accepted",
                    "reason": "sent to the EA inbox",
                    "received_at": "2026-09-27T12:00:00Z",
                }
                return ok({**found, "deliveries": [accepted]}) if found else err(404, "No such webhook")
            case "POST", ["channels", channel_id, "rotate"]:
                found = self._channel(channel_id)
                return (
                    ok({"channel": {**found, "secret_pending": "reveal"}, "secret": None}) if found else None
                )
            case "GET", ["archive", "settings"]:
                count = 5 if params.get("days") == "1" else 1
                preview = {
                    "count": count,
                    "tasks": [{"id": "t-old", "title": "Old spike", "idle_since": "2026-09-20"}],
                }
                archived = {
                    "count": 4,
                    "stored_bytes": 2_000_000,
                    "table_bytes": 3_000_000,
                    "files_bytes": 50_000_000,
                }
                return ok({"settings": self.archive, "preview": preview, "archived": archived})
            case "GET", ["storage"]:
                return ok(self.storage)
            case "GET", ["storage", "backup"]:
                return ok(self.backup)
            case "PUT", ["storage", "backup"]:
                if not str(body["folder"]).startswith("/"):
                    return err(400, "The backup folder must be an absolute path")
                self.backup = {**self.backup, "folder": body["folder"], "same_disk": False}
                return ok(self.backup)
            case "GET", ["tasks", task_id, "files", "roots"]:
                return ok(ROOTS) if task_id == TASK_LOGOUT else None
            case "GET", ["tasks", task_id, "files", "tree"]:
                return ok(tree(params.get("root"), params.get("path"))) if task_id == TASK_LOGOUT else None
            case "GET", ["storage", "agents", task_id, "clean"]:
                return ok(self.clean_plan)
            case "POST", ["storage", "agents", task_id, "clean"]:
                return ok(
                    {
                        "removed": [{"path": body["dirs"][0], "bytes": 900_000_000}],
                        "refused": [{"path": body["dirs"][1], "reason": "process 7 works in it"}],
                        "freed_bytes": 900_000_000,
                    }
                )
            case "PUT", ["archive", "settings"]:
                self.archive = {**body, "updated_at": "now"}
                return ok({"settings": self.archive, "preview": {"count": 0, "tasks": []}, "archived": {}})
            case "POST", ["archive", "sweep"]:
                return ok({"archived": [{"task_id": "t-old", "title": "Old spike"}], "failed": []})
            case "GET", ["tasks", _, "dreams"]:
                return ok(self.dreams)
            case "POST", ["dreams", "now"]:
                return ok({"queued": 3, "skipped": {}})
            case "POST", ["dreams", "notes", "clean"]:
                return ok({"agents": 2, "cleaned": 3, "own": 1, "left": 1})
            case "GET", ["dreams", "settings"]:
                return ok(self.dream_settings)
            case "PUT", ["dreams", "settings"]:
                self.dream_settings = {**self.dream_settings, **body}
                return ok(self.dream_settings)
            case "GET", ["dreams"]:
                return ok(None)
            case "GET", ["dreams", "off"]:
                return ok(self.dreams_off)
            case "GET", ["dreams", "log"]:
                return ok(self.dream_log)
            case "GET", ["dreams", "friction"]:
                self.friction_asked.append(dict(params))
                return ok(self.friction)
            case "GET", ["dreams", "tidies"]:
                return ok(self.tidies)
            case "POST", ["dreams", "tidies", _, "undo"]:
                return ok({"id": 7, "label": "ci-alerts", "state": "undone"})
            case "GET", ["trash"]:
                return ok(self.trash)
            case "POST", ["trash", _, "restore"]:
                return ok({"id": 4, "original_path": "/work/old-notes.md"})
            case "PUT", ["tasks", _, "dreaming"] | ["workspaces", _, "dreaming"]:
                return ok(body)
            case "GET", ["workspaces"]:
                return ok([{"id": "w-client", "name": "Client", "position": 0}])
            case "GET", ["revisions", "unseen"]:
                return ok(self.unseen)
            case "GET", ["revisions"] if "task_id" in params:
                return ok(
                    [
                        r
                        for (kind, object_id), revs in self.revisions.items()
                        if kind == params["object_type"] and object_id.startswith(f"{params['task_id']}:")
                        for r in revs
                    ]
                )
            case "GET", ["revisions"]:
                return ok(self.revisions.get((params["object_type"], params["object_id"]), []))
            case "POST", ["revisions", "seen"]:
                return ok(None)
            case "POST", ["revisions", revision_id, "revert"]:
                return ok({"id": int(revision_id) + 100})
            case "PUT", ["context", "files", key]:
                if body["base_hash"] != "h":
                    return err(409, "Conflict", "The file changed since it was read")
                return ok({"key": key, "content": body["content"]})
            case "POST", ["plugins", "defaults"]:
                if not body["path"].startswith("/"):
                    return err(400, "Invalid request", "path must be absolute")
                return ok({"id": "new-plugin", "name": "review-kit", "path": body["path"], "enabled": True})
            case "PATCH", ["plugins", "defaults", plugin_id]:
                return ok({"id": plugin_id, **body})
            case "DELETE", ["plugins", "defaults", _]:
                return httpx.Response(204)
            case "PATCH", ["shared-tools", name]:
                return ok({"name": name, **body})
            case "DELETE", ["shared-tools", _]:
                return httpx.Response(204)
            case "POST", ["mcp", "servers"]:
                return ok({"name": body["name"], "scope": body["scope"]})
            case "DELETE", ["mcp", "servers", name]:
                return ok({"name": name, "scope": params["scope"]})
            case "POST", ["mcp", name, "reconnect"]:
                return ok({"name": name, "status": "failed", "error": "connection refused", "tools": []})
            case "POST", ["mcp", _, "auth", "start"]:
                return ok(
                    {
                        "session_id": "sess-1",
                        "authorization_url": "https://claude.ai/a",
                        "callback_expected": False,
                    }
                )
            case "GET", ["sessions"]:
                return ok({"sessions": self.sessions, "total": len(self.sessions)})
            case "POST", ["sessions", "import"]:
                return ok(
                    [
                        {"session_id": s["session_id"], "task_id": "new-task", "error": None}
                        for s in body["sessions"]
                    ]
                )
            case "POST", ["account", "limits", "refresh"]:
                return ok({**self.account_limits, "checked_at": "2026-09-27T12:00:00.000Z"})
            case "POST", ["capabilities", "refresh"]:
                return ok(self.capabilities)
            case "GET", ["ea", "settings"]:
                return ok(self.ea)
            case "PUT", ["ea", "settings"]:
                if len(body["wake_phrase"].split()) > 4:
                    return err(400, "Invalid request", "wake_phrase: Use at most 4 words")
                self.ea = {**body, "updated_at": "now"}
                return ok(self.ea)
            case "GET", ["resources"]:
                return ok(RESOURCES)
            case "GET", ["sandbox"]:
                policy = {
                    "enabled": True,
                    "allowed_domains": ["github.com", "pypi.org"],
                    "hidden_paths": ["~/work"],
                }
                return ok({"policy": policy, "token_mode": "none"})
            case "GET", ["runtimes"]:
                message = "The program you named reports 0.1.0; this Seti needs 0.2.0"
                failure = {"reason": "program", "message": message}
                offers = [
                    {"runtime": "claude", "models": [{"id": "opus"}, {"id": "sonnet"}]},
                    {"runtime": "gemini", "models": [{"id": "gemini-4-neon"}]},
                ]
                codex = {"state": "failed", "failure": failure, "pinned": "0.2.0"}
                fix = "Use Seti's own Codex 0.2.0, or name a program of that version, in Settings, Runtimes."
                failing = [{"runtime": "codex", "reason": "program", "message": message, "fix": fix}]
                listed = {"codex": codex, "gemini": {"state": "ready"}, "offers": offers, "failing": failing}
                return ok(listed)
            case _:
                return None


BACKUP = {
    "level": "ok",
    "folder": "/mnt/backup/seti",
    "interval_hours": 24,
    "last_good": {
        "at": "2026-09-27T09:00:00.000Z",
        "ok": True,
        "folder": "/mnt/backup/seti",
        "file": "seti-20260927T090000Z.pgdump.enc",
        "bytes": 48_000_000,
        "reason": None,
    },
    "last_run": None,
    "same_disk": False,
    "reasons": [],
}

STORAGE = {
    "health": {
        "level": "warning",
        "checked_at": "2026-12-02T22:00:00.000Z",
        "paused": [],
        "disks": [
            {
                "path": "/home/u/.seti",
                "holds": ["data", "work"],
                "total_bytes": 500_000_000_000,
                "free_bytes": 42_000_000_000,
                "loss_per_day": 14_000_000_000,
                "days_left": 3,
                "level": "warning",
                "docker_bytes": 128_000_000_000,
            },
            {
                "path": "/var/lib/postgresql",
                "holds": ["postgres"],
                "total_bytes": 120_000_000_000,
                "free_bytes": 70_000_000_000,
                "loss_per_day": None,
                "days_left": None,
                "level": "ok",
            },
        ],
    },
    "total_bytes": 40_000_000_000,
    "rebuildable_bytes": 9_000_000_000,
    "nightly_freed_week_bytes": 31_000_000_000,
    "agents": [
        {
            "task_id": TASK_LOGOUT,
            "title": "Fix the logout button",
            "state": "idle",
            "last_activity": "2026-09-27T10:00:00.000Z",
            "size": {"bytes": 30_000_000_000, "files": 400_000, "capped": True},
            "rebuildable_bytes": 9_000_000_000,
            "folders": [
                {"kind": "clone", "path": "/home/u/work/logout-fix", "size": None, "owned": True},
            ],
            "nightly_freed_week_bytes": 29_000_000_000,
            "nightly_out": "workspace",
        }
    ],
    "orphans": [
        {
            "path": "/home/u/work/old-clone",
            "kind": "folder",
            "where": "/home/u/work",
            "size": {"bytes": 3_000_000_000, "files": 10, "capped": False},
            "modified_at": "2026-09-01T10:00:00.000Z",
            "kept": "it has 2 commit(s) that are not pushed",
        }
    ],
    "measuring": False,
    "schedule": {
        "enabled": False,
        "idle_days": 14,
        "nightly": True,
        "last_run_at": None,
        "last_freed_bytes": None,
    },
    "docker": {
        "images": {"count": 40, "bytes": 90_000_000_000, "reclaimable_bytes": 80_000_000_000},
        "containers": {"count": 2, "bytes": 2_000_000_000, "reclaimable_bytes": 0},
        "volumes": {"count": 3, "bytes": 6_000_000_000, "reclaimable_bytes": 1_000_000_000},
        "build_cache": {"count": 900, "bytes": 30_000_000_000, "reclaimable_bytes": 28_000_000_000},
        "total_bytes": 128_000_000_000,
        "prunable_bytes": 108_000_000_000,
        "measured_at": "2026-09-27T11:55:00.000Z",
        "root_dir": "/data/docker",
        "disk_path": "/home/u/.seti",
        "unused_images": [
            {"name": "shop-web:latest", "bytes": 60_000_000_000, "built_here": True},
            {"name": "postgres:16", "bytes": 20_000_000_000, "built_here": False},
        ],
        "unused_image_count": 2,
        "unused_built_here_count": 1,
    },
}
ROOTS = [
    {"id": "cwd", "label": "logout", "path": "/home/u/work/logout", "kind": "cwd", "exists": True},
    {"id": "workspace", "label": "Workspace", "path": "/s/ws", "kind": "workspace", "exists": True},
]


def tree(root: str | None, path: str | None) -> dict[str, Any]:
    entries = [
        {
            "name": "node_modules",
            "path": "node_modules",
            "type": "dir",
            "mtime": "2026",
            "size": {"bytes": 900_000_000, "files": 12_000, "capped": False},
            "git": None,
            "rebuildable": True,
        },
        {
            "name": "app",
            "path": "app",
            "type": "dir",
            "mtime": "2026",
            "size": {"bytes": 2_000_000_000, "files": 30, "capped": True},
            "git": {"branch": "main", "dirty": 2, "ahead": 1, "behind": 0},
            "rebuildable": False,
        },
        {"name": "notes.md", "path": "notes.md", "type": "file", "mtime": "2026", "size": {"bytes": 2000}},
    ]
    size = {"bytes": 3_000_000_000, "files": 12_031, "capped": True}
    return {
        "root": root,
        "path": path,
        "size": size,
        "entries": entries if root == "cwd" else [],
        "measuring": False,
    }


CLEAN_TARGETS: list[dict[str, Any]] = [
    {
        "dir": "/home/u/work/logout/node_modules",
        "base": "/home/u/work/logout",
        "path": "node_modules",
        "bytes": 900_000_000,
    },
    {
        "dir": "/home/u/work/logout/app/dist",
        "base": "/home/u/work/logout",
        "path": "app/dist",
        "bytes": 1000,
    },
]
CLEAN_PLAN: dict[str, Any] = {
    "task_id": TASK_LOGOUT,
    "title": "Fix the logout button",
    "targets": CLEAN_TARGETS,
    "bytes": 900_001_000,
    "refused": None,
    "kept": [],
    "measuring": False,
}

RESOURCES = {
    "host": {
        "cpus": 8,
        "load": [1.25, 1.0, 0.9],
        "cpu_percent": 23.4,
        "memory": {
            "total_bytes": 16_000_000_000,
            "used_bytes": 8_000_000_000,
            "available_bytes": 8_000_000_000,
        },
        "swap": {"total_bytes": 0, "used_bytes": 0},
        "disks": [{"mount": "/", "used_percent": 72.2, "free_bytes": 40_000_000_000}],
    },
    "components": [
        {"name": "Seti server", "state": "up", "rss_bytes": 800_000_000},
        {"name": "Redis", "state": "down", "rss_bytes": 0},
    ],
    "tasks": [
        {
            "task": {"id": "t", "title": "Fix the login redirect bug"},
            "rss_bytes": 1_100_000_000,
            "tool": {"name": "Bash", "command": "npm test"},
        }
    ],
    "totals": {"rss_bytes": 1_100_000_000},
    "anomalies": [{"message": "Disk / is 72% full"}],
}


@pytest.fixture
def fake() -> SettingsFake:
    return SettingsFake()


@pytest.fixture
def tools(fake: SettingsFake) -> EaTools:
    client = SetiClient("http://127.0.0.1:3006", transport=httpx.MockTransport(fake.handle))
    return EaTools(client, now=lambda: NOW)


async def confirm(tools: EaTools, name: str, args: dict[str, Any]) -> tuple[ToolResult, ToolResult]:
    asked = await tools.call(name, args)
    tools.user_turn("yes")
    done = await tools.call(name, {**args, "confirmed": True})
    return asked, done


def writes(fake: FakeSeti) -> list[tuple[str, str, Any]]:
    return [(m, p, b) for m, p, _q, b in fake.writes()]


def test_every_settings_write_is_gated_and_announced() -> None:
    reads = {spec.name for spec in SETTINGS_SPECS} - SETTINGS_WRITES
    assert reads == {
        "list_channels",
        "list_my_channels",
        "get_channel",
        "test_channel_script",
        "get_archive_settings",
        "list_archived_agents",
        "list_changes",
        "reconnect_mcp_server",
        "list_sessions",
        "resource_usage",
        "get_ea_settings",
        "get_memory_cap",
        "get_security_settings",
    }
    for name in SETTINGS_WRITES:
        assert action_line(ToolCall(name, {})) is None
        assert action_line(ToolCall(name, {"confirmed": True})) is not None


@pytest.mark.parametrize(
    ("name", "args"),
    [
        ("create_channel", {"name": "Uptime 2"}),
        ("update_channel", {"channel": "uptime", "subscribe_ea": False}),
        ("subscribe_channel", {"channel": "uptime", "subscriber": "logout", "events": ["disk"]}),
        ("unsubscribe_channel", {"channel": "uptime", "subscriber": "ea"}),
        ("delete_channel", {"channel": "uptime"}),
        ("test_channel", {"channel": "uptime"}),
        ("rotate_channel_secret", {"channel": "uptime"}),
        ("create_poller", {"name": "Feed", "script": "export default () => []"}),
        ("create_reminder", {"name": "Nudge", "script": "export default () => 'hi'"}),
        ("set_auto_archive", {"days": 1}),
        ("run_archive_sweep", {}),
        ("write_context_file", {"append": "Be brief."}),
        ("mark_changes_seen", {"pack": "triage"}),
        ("remove_plugin", {"plugin": "acme"}),
        ("set_plugin_enabled", {"plugin": "acme", "enabled": False}),
        ("add_mcp_server", {"name": "tracker", "url": "https://mcp.tracker.test/mcp"}),
        ("remove_mcp_server", {"server": "langfuse"}),
        ("start_mcp_sign_in", {"server": "claude.ai Gmail"}),
        ("import_sessions", {"sessions": ["flaky login"]}),
        ("update_ea_settings", {"wake_enabled": True}),
        ("set_memory_cap", {"cap_gb": "8"}),
        ("set_memory_cap", {"agent": "logout", "default": True}),
        ("set_memory_cap", {"agent": "logout", "compact_instructions": "Keep the plan."}),
        ("set_memory_cap", {"cpu_cores": "2"}),
        ("set_memory_cap", {"agent": "logout", "cpu_default": True}),
    ],
)
async def test_every_write_asks_first_and_acts_only_after_a_yes(
    tools: EaTools, fake: SettingsFake, name: str, args: dict[str, Any]
) -> None:
    fake.revisions[("context_pack", PACK_TRIAGE)] = []
    asked = await tools.call(name, args)
    assert asked.ok, asked.text
    assert asked.summary.startswith("Asked first"), asked.text
    same_turn = await tools.call(name, {**args, "confirmed": True})
    assert same_turn.summary.startswith("Asked first")
    assert writes(fake) == []
    tools.user_turn("yes")
    done = await tools.call(name, {**args, "confirmed": True})
    assert done.ok, done.text
    assert writes(fake) != []


async def test_webhooks_are_listed_and_explained_for_the_sender(tools: EaTools) -> None:
    listed = await tools.call("list_channels", {})
    assert listed.text == (
        '1 webhook:\n- Uptime (Generic): reports to you; last event 20 minutes ago: "api down"; '
        "last delivery refused 10 minutes ago (signature mismatch)"
    )
    detail = await tools.call("get_channel", {"channel": "uptime"})
    assert "Its URL is https://seti.example.com/hooks/" in detail.text
    assert "X-Seti-Signature" in detail.text
    assert "Authorization: Bearer" in detail.text
    assert "It reads the best-effort mapping." in detail.text


async def test_a_new_webhook_never_carries_its_secret_to_the_ea(tools: EaTools, fake: SettingsFake) -> None:
    asked, done = await confirm(
        tools, "create_channel", {"name": "Deploys", "preset": "github", "mapping": ["title=/x"]}
    )
    assert not asked.ok
    assert asked.text == "Only generic webhooks take a field mapping."
    asked, done = await confirm(tools, "create_channel", {"name": "Deploys", "preset": "github"})
    assert "Seti issues its signing secret; the user copies it once from Settings, Channels" in asked.text
    assert done.ok
    assert "X-Hub-Signature-256" in done.text
    assert "in Settings, Channels they press Show on this webhook" in done.text
    assert SECRET_WORD not in done.text
    assert writes(fake) == [
        (
            "POST",
            "/api/channels",
            {"name": "Deploys", "preset": GITHUB, "subscribe_ea": False, "mapping": {}},
        )
    ]
    sentry = await confirm(tools, "create_channel", {"name": "Errors", "preset": "sentry"})
    assert "pastes the secret Sentry issued in Settings, Channels" in sentry[1].text
    rotate = await tools.call("rotate_channel_secret", {"channel": "errors"})
    assert not rotate.ok
    assert "Sentry issues the secret of Errors" in rotate.text


async def test_a_webhook_source_resolves_by_name_and_offers_only_mods_that_are_on(
    tools: EaTools, fake: SettingsFake
) -> None:
    asked, done = await confirm(tools, "create_channel", {"name": "CI", "preset": "GitHub"})
    assert 'This creates the GitHub webhook "CI"' in asked.text
    assert done.ok
    assert writes(fake)[-1][2]["preset"] == GITHUB
    fake.mods_off.add("github-webhooks")
    refused = await tools.call("create_channel", {"name": "CI 2", "preset": "github"})
    assert not refused.ok
    assert refused.text.startswith("Seti takes no webhook source github now; it takes Generic, Sentry.")


async def test_a_webhook_whose_mod_is_off_says_it_refuses_deliveries(
    tools: EaTools, fake: SettingsFake
) -> None:
    off = channel("g" * 24, "Repo", GITHUB, unavailable="The GitHub webhooks mod is off")
    fake.channels.append(off)
    listed = await tools.call("list_channels", {})
    assert (
        "- Repo (GitHub): reports to you; no deliveries yet; "
        "refuses deliveries: The GitHub webhooks mod is off" in listed.text
    )
    detail = await tools.call("get_channel", {"channel": "repo"})
    assert (
        "It refuses deliveries: The GitHub webhooks mod is off; the user turns its mod on in Settings, Mods."
        in detail.text
    )


async def test_agents_and_the_ea_subscribe_with_filters(tools: EaTools, fake: SettingsFake) -> None:
    asked, done = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "events": ["Disk", "cpu"]}
    )
    assert "This sends cpu and disk from the webhook Uptime to the agent" in asked.text
    assert "as updates it acts on under its update mode" in asked.text
    assert done.text == 'Subscribed the agent "Fix the logout button" to the webhook Uptime: cpu and disk.'
    assert writes(fake) == [
        (
            "POST",
            f"/api/channels/{HOOK}/subscriptions",
            {"target": "task", "task_id": TASK_LOGOUT, "events": ["cpu", "disk"]},
        )
    ]
    detail = await tools.call("get_channel", {"channel": "uptime"})
    assert "It delivers to you: every event; Fix the logout button: cpu and disk." in detail.text
    listed = await tools.call("list_channels", {})
    assert "- Uptime (Generic): reports to you, feeds 1 agent;" in listed.text

    same = await tools.call("subscribe_channel", {"channel": "uptime", "subscriber": "ea"})
    assert same.text == "Your inbox already takes every event from Uptime."
    _, narrowed = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "ea", "events": ["disk"]}
    )
    assert narrowed.text == "Your inbox now takes disk from the webhook Uptime."
    assert writes(fake)[-1] == ("PUT", f"/api/channels/{HOOK}/subscriptions/1", {"events": ["disk"]})

    bad = await tools.call("subscribe_channel", {"channel": "uptime", "subscriber": "ea", "events": ["a,b"]})
    assert not bad.ok
    assert bad.summary == "Bad event kind"


async def test_an_agent_subscription_says_when_the_agent_gets_its_updates(
    tools: EaTools, fake: SettingsFake
) -> None:
    asked, done = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "delivery": "Now"}
    )
    assert "and hands its updates to the agent at once, joining a running turn at its next step" in asked.text
    assert done.text.endswith(
        'The agent "Fix the logout button" now gets its updates at once, during a running turn too.'
    )
    assert writes(fake)[-1] == (
        "POST",
        f"/api/channels/{HOOK}/subscriptions",
        {"target": "task", "task_id": TASK_LOGOUT, "events": None, "delivery": "now"},
    )
    detail = await tools.call("get_channel", {"channel": "uptime"})
    assert "Fix the logout button: every event, at once, during a running turn too." in detail.text

    same = await tools.call(
        "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "delivery": "now"}
    )
    assert same.text == (
        'The agent "Fix the logout button" already takes every event from Uptime, '
        "at once, during a running turn too."
    )
    asked, held = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "delivery": "with_message"}
    )
    assert "this holds its updates for the user's next message to the agent" in asked.text
    assert held.text.endswith("now gets its updates with the user's next message.")
    sub_id = fake.channels[0]["subscriptions"][-1]["id"]
    path = f"/api/channels/{HOOK}/subscriptions/{sub_id}/delivery"
    assert writes(fake)[-1] == ("PUT", path, {"delivery": "with_message"})
    _, follows = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "delivery": "agent"}
    )
    assert follows.text.endswith("now gets its updates as its update mode says.")
    assert writes(fake)[-1] == ("PUT", path, {"delivery": None})

    inbox = await tools.call(
        "subscribe_channel", {"channel": "uptime", "subscriber": "ea", "delivery": "now"}
    )
    assert inbox.summary == "Bad delivery"
    bad = await tools.call(
        "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "delivery": "interrupt"}
    )
    assert bad.text == "Unknown delivery interrupt. Use now, after_turn, with_message or agent."


async def test_the_ea_lists_its_own_channels_and_changes_them_only_after_a_yes(
    tools: EaTools, fake: SettingsFake
) -> None:
    mine = await tools.call("list_my_channels", {})
    assert mine.text == "Your inbox takes events from 1 channel:\n- Uptime (webhook): every event"
    fake.channels[0]["subscriptions"] = []
    none = await tools.call("list_my_channels", {})
    assert none.text == "You subscribe to no channel: no channel event reaches your inbox."
    asked = await tools.call(
        "subscribe_channel", {"channel": "uptime", "subscriber": "ea", "confirmed": True}
    )
    assert asked.summary.startswith("Asked first")
    assert writes(fake) == []
    tools.user_turn("yes")
    done = await tools.call("subscribe_channel", {"channel": "uptime", "subscriber": "ea", "confirmed": True})
    assert done.ok, done.text
    assert writes(fake) == [("POST", f"/api/channels/{HOOK}/subscriptions", {"target": "ea", "events": None})]
    mine = await tools.call("list_my_channels", {})
    assert "- Uptime (webhook): every event" in mine.text


async def test_your_inbox_reports_or_acts_on_a_channel_and_agents_have_no_mode(
    tools: EaTools, fake: SettingsFake
) -> None:
    fake.channels[0]["subscriptions"][0]["events"] = ["disk"]
    asked, done = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "ea", "mode": "Act"}
    )
    assert "For alerts from the webhook Uptime, this lets you send their work to an agent" in asked.text
    assert done.text == "Alerts from the webhook Uptime: you now send their work to an agent without asking."
    assert writes(fake) == [("PUT", f"/api/channels/{HOOK}/subscriptions/1/mode", {"mode": "act"})]
    mine = await tools.call("list_my_channels", {})
    assert "- Uptime (webhook): disk; you act on its alerts" in mine.text
    detail = await tools.call("get_channel", {"channel": "uptime"})
    assert "It delivers to you (act): disk." in detail.text
    same = await tools.call("subscribe_channel", {"channel": "uptime", "subscriber": "ea", "mode": "act"})
    assert same.text == "Your inbox already takes disk from Uptime, and you already act on its alerts."

    _, both = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "ea", "events": [], "mode": "report"}
    )
    assert both.text == (
        "Your inbox now takes every event from the webhook Uptime. Alerts from the webhook Uptime: you now "
        "report them and ask before acting."
    )
    assert writes(fake)[-2:] == [
        ("PUT", f"/api/channels/{HOOK}/subscriptions/1", {"events": None}),
        ("PUT", f"/api/channels/{HOOK}/subscriptions/1/mode", {"mode": "report"}),
    ]

    agent = await tools.call(
        "subscribe_channel", {"channel": "uptime", "subscriber": "logout", "mode": "act"}
    )
    assert not agent.ok
    assert agent.summary == "Bad mode"
    bad = await tools.call("subscribe_channel", {"channel": "uptime", "subscriber": "ea", "mode": "auto"})
    assert bad.text == "Unknown mode auto. Use report or act."

    fake.channels[0]["subscriptions"] = []
    _, added = await confirm(
        tools, "subscribe_channel", {"channel": "uptime", "subscriber": "ea", "mode": "act"}
    )
    assert added.text.endswith("you now send their work to an agent without asking.")
    assert writes(fake)[-1] == (
        "POST",
        f"/api/channels/{HOOK}/subscriptions",
        {"target": "ea", "events": None, "mode": "act"},
    )


async def test_the_inbox_switch_and_unsubscribing_go_through_subscriptions(
    tools: EaTools, fake: SettingsFake
) -> None:
    _, off = await confirm(tools, "update_channel", {"channel": "uptime", "subscribe_ea": False})
    assert off.text == "Updated the webhook Uptime: it keeps its events out of your inbox."
    assert writes(fake) == [("DELETE", f"/api/channels/{HOOK}/subscriptions/1", None)]
    fake.channels[0]["subscriptions"] = []
    _, on = await confirm(tools, "update_channel", {"channel": "uptime", "subscribe_ea": True})
    assert on.text == "Updated the webhook Uptime: it sends its events to your inbox."
    assert writes(fake)[-1] == ("POST", f"/api/channels/{HOOK}/subscriptions", {"target": "ea"})
    missing = await tools.call("unsubscribe_channel", {"channel": "uptime", "subscriber": "logout"})
    assert not missing.ok
    assert missing.text == 'The agent "Fix the logout button" does not subscribe to Uptime.'


async def test_generic_mapping_is_parsed_and_checked(tools: EaTools, fake: SettingsFake) -> None:
    bad = await tools.call("update_channel", {"channel": "uptime", "mapping": ["name=/a"]})
    assert not bad.ok
    assert bad.summary == "Bad mapping"
    _, done = await confirm(tools, "update_channel", {"channel": "uptime", "mapping": ["title=/alert/name"]})
    assert done.text == "Updated the webhook Uptime: it makes it read title from /alert/name."
    assert writes(fake) == [("PUT", f"/api/channels/{HOOK}", {"mapping": {"title": "/alert/name"}})]


async def test_archive_settings_sweep_and_list(tools: EaTools, fake: SettingsFake) -> None:
    read = await tools.call("get_archive_settings", {})
    assert read.text.splitlines() == [
        "Auto-archive is on: complete agents idle 3 days or more are archived.",
        "Archived agents are kept until deleted by hand.",
        "Agents a Seti restart cuts off get one message to check their work and go on, unless they were "
        "waiting on the user.",
        "An agent that runs the same call again after 2 identical results waits for the user to allow it.",
        "The rule would archive 1 agent: Old spike (idle since 7 days ago) now.",
        "The archive holds 4 agents in 2 MB, and their packed folders take 50 MB.",
    ]
    asked, done = await confirm(tools, "set_auto_archive", {"days": 1})
    assert "right now it would archive 5 agents" in asked.text
    assert done.text == (
        "Auto-archive is now on: complete agents idle 1 day or more are archived. "
        "Archived agents are kept until deleted by hand."
    )
    same = await tools.call("set_auto_archive", {"days": 1})
    assert same.summary == "Nothing to change"
    asked, done = await confirm(tools, "set_auto_archive", {"delete_after_days": 30})
    assert "Archived agents are deleted with their files 30 days after archiving." in asked.text
    assert fake.archive["delete_after_days"] == 30
    _, done = await confirm(tools, "set_auto_archive", {"delete_after_days": 0})
    assert fake.archive["delete_after_days"] is None
    asked, done = await confirm(tools, "set_auto_archive", {"resume_after_restart": False})
    assert "Agents a Seti restart cuts off wait for the user to retry or reply." in asked.text
    assert fake.archive["resume_after_restart"] is False
    assert done.text.endswith("Agents a Seti restart cuts off wait for the user to retry or reply.")
    off = "Agents may repeat a call that keeps giving the same result without asking."
    asked, done = await confirm(tools, "set_auto_archive", {"repeat_guard": False})
    assert f"What it would do: {off}" in asked.text
    assert "restart" not in asked.text
    assert fake.archive["repeat_guard"] is False
    assert fake.archive["resume_after_restart"] is False
    assert done.text.endswith(off)
    assert "restart" not in done.text
    _, swept = await confirm(tools, "run_archive_sweep", {})
    assert swept.text == "Archived 1 agent: Old spike."


async def test_context_file_write_uses_the_hash_it_read(tools: EaTools, fake: SettingsFake) -> None:
    asked, done = await confirm(tools, "write_context_file", {"append": "Always be brief."})
    assert "This changes user-level CLAUDE.md: it adds at its end" in asked.text
    assert "Every agent reads it from its next session." in asked.text
    assert done.ok
    method, path, body = writes(fake)[0]
    assert (method, path, body["base_hash"]) == ("PUT", "/api/context/files/user", "h")
    assert body["content"].endswith("\n\nAlways be brief.\n")
    missing = await tools.call("write_context_file", {})
    assert missing.text == "The content or append argument is missing."


async def test_changes_by_agents_are_listed_reverted_and_marked_seen(
    tools: EaTools, fake: SettingsFake
) -> None:
    change = {
        "id": 7,
        "at": "2026-09-27T10:00:00.000Z",
        "actor": "agent",
        "task_title": "Fix the login redirect bug",
        "kind": "updated",
        "before": {"body": "a", "name": "Triage sources"},
        "after": {"body": "b", "name": "Triage sources"},
        "reason": "tighter body",
    }
    fake.revisions[("context_pack", PACK_TRIAGE)] = [change]
    unseen = {"object_type": "context_pack", "object_id": PACK_TRIAGE, "revision_id": 7, "at": change["at"]}
    fake.unseen = [unseen]
    listed = await tools.call("list_changes", {})
    assert listed.text.splitlines()[1] == (
        "- context pack Triage sources: change 7, 2 hours ago: the agent in Fix the login redirect "
        'bug changed its body, saying "tighter body"'
    )
    asked, done = await confirm(tools, "revert_change", {"pack": "triage"})
    assert "This undoes change 7" in asked.text
    assert done.ok
    _, seen = await confirm(tools, "mark_changes_seen", {})
    assert seen.ok
    assert writes(fake) == [
        ("POST", "/api/revisions/7/revert", {}),
        ("POST", "/api/revisions/seen", {"object_type": "context_pack", "object_id": PACK_TRIAGE}),
    ]


async def test_dream_memory_changes_are_listed_reverted_and_marked_seen(
    tools: EaTools, fake: SettingsFake
) -> None:
    memory = f"{TASK_LOGOUT}:MEMORY.md"
    change: dict[str, Any] = {
        "id": 12,
        "at": "2026-09-27T10:00:00.000Z",
        "actor": "system",
        "task_id": TASK_LOGOUT,
        "task_title": "Fix the logout button",
        "object_type": "memory_file",
        "object_id": memory,
        "kind": "updated",
        "before": {"text": "- a", "sha256": "1"},
        "after": {"text": "- b", "sha256": "2"},
        "reason": "dream 2026-09-27",
    }
    created: dict[str, Any] = {
        **change,
        "id": 11,
        "object_id": f"{TASK_LOGOUT}:topics/new.md",
        "before": {"text": "", "sha256": "", "deleted": True},
    }
    fake.revisions[("memory_file", memory)] = [change]
    fake.revisions[("memory_file", f"{TASK_LOGOUT}:topics/new.md")] = [created]
    fake.unseen = [{"object_type": "memory_file", "object_id": memory, "revision_id": 12, "at": change["at"]}]
    listed = await tools.call("list_changes", {})
    assert listed.text.splitlines()[1] == (
        "- memory file MEMORY.md: change 12, 2 hours ago: Seti's dream rewrote memory file MEMORY.md, "
        'saying "dream 2026-09-27"'
    )
    history = await tools.call("list_changes", {"memory": "logout"})
    assert history.text.splitlines()[0] == "Changes to the memory of Fix the logout button, newest first:"
    assert "created memory file topics/new.md" in history.text.splitlines()[2]
    asked, done = await confirm(tools, "revert_change", {"memory": "logout"})
    assert "This undoes change 12" in asked.text
    assert done.ok
    _, seen = await confirm(tools, "mark_changes_seen", {"memory": "logout"})
    assert seen.ok
    assert writes(fake) == [
        ("POST", "/api/revisions/12/revert", {}),
        ("POST", "/api/revisions/seen", {"object_type": "memory_file", "object_id": memory}),
        (
            "POST",
            "/api/revisions/seen",
            {"object_type": "memory_file", "object_id": f"{TASK_LOGOUT}:topics/new.md"},
        ),
    ]


async def test_dreams_are_read_and_dream_now_started_for_every_agent_after_a_yes(
    tools: EaTools, fake: SettingsFake
) -> None:
    none = await tools.call("dreams", {"task": "logout"})
    assert none.text == "Fix the logout button has not dreamt yet."
    fake.dreams = [
        {
            "night": "2026-11-23",
            "state": "done",
            "reason": None,
            "memory_changes": 2,
            "cost_usd": 0.24,
            "report": {"summary": "Merged the deploy notes", "tidied": ["MEMORY.md: one rule"]},
        }
    ]
    read = await tools.call("dreams", {"task": "logout"})
    assert read.text.splitlines()[1:] == [
        "- Night of 2026-11-23: done, 2 memory files changed, $0.24",
        "  Merged the deploy notes",
        "  Tidied: MEMORY.md: one rule",
    ]
    one = await tools.call("dreams", {"task": "logout", "start": True})
    assert not one.ok
    asked, started = await confirm(tools, "dreams", {"start": True})
    assert "one sandboxed dream of each agent" in asked.text
    assert started.text == "Dream now started for 3 agents, one after another."
    assert writes(fake)[-1][0:2] == ("POST", "/api/dreams/now")


async def test_the_friction_ledger_is_read_for_the_fleet_and_one_agent_without_any_text(
    tools: EaTools, fake: SettingsFake
) -> None:
    empty = await tools.call("dreams", {"friction": True})
    assert empty.text == "No friction in the last 14 days."
    merge = {"label": "Bash gh pr merge: asked the user (approved)", "count": 9, "calls": 0, "days": 3}
    fake.friction = {
        "days": 14,
        "fleet": [{**merge, "seconds": 1500, "agents": 4, "case": True}],
        "agents": [
            {
                "task_id": TASK_LOGOUT,
                "title": "Fix the logout button",
                "patterns": [{**merge, "seconds": 600, "others": 3, "case": True, "refs": [{"id": 4}]}],
            }
        ],
    }
    fleet = await tools.call("dreams", {"friction": True})
    assert fleet.text.splitlines() == [
        "Friction across agents, last 14 days, by cost:",
        "- Bash gh pr merge: asked the user (approved): 9 times, 25 min, 3 days, 4 agents, repeats",
        "Fix the logout button, last 14 days:",
        "- Bash gh pr merge: asked the user (approved): 9 times, 10 min, 3 days, 3 other agents, repeats",
    ]
    one = await tools.call("dreams", {"friction": True, "task": "logout"})
    assert "Fix the logout button, last 14 days:" in one.text
    assert fake.friction_asked[-1] == {"days": "14", "task": TASK_LOGOUT}
    assert fake.friction_asked[0] == {"days": "14"}


async def test_dreaming_names_the_agents_and_workspaces_switched_out(
    tools: EaTools, fake: SettingsFake
) -> None:
    fake.dreams_off = {"tasks": [TASK_LOGOUT], "workspaces": ["w-client"]}
    read = await tools.call("dreams", {})
    assert "Switched out of Dreaming: agents Fix the logout button; workspaces Client." in read.text


async def test_dreaming_reads_what_dreams_changed_and_no_sweep(tools: EaTools, fake: SettingsFake) -> None:
    totals = {"dreams": 4, "cost_usd": 1.5, "memory_bytes": -2000, "index_lines": -3, "unsubscribed": 1}
    fake.dream_log = {"days": 30, "nights": [], "totals": totals}
    read = await tools.call("dreams", {})
    assert (
        "Last 30 days: 4 dreams, $1.50, memory -2000 bytes and -3 index lines, 1 subscription removed."
        in read.text
    )
    assert "clone" not in read.text
    assert "freed" not in read.text


async def test_clean_notes_counts_are_read_and_it_runs_after_a_yes(
    tools: EaTools, fake: SettingsFake
) -> None:
    done = [{"title": "Builder", "cleaned": 3, "own": 1}]
    fake.dream_log = {**fake.dream_log, "notes": {"pending": 2, "done": done}}
    read = await tools.call("dreams", {})
    assert (
        "Clean notes: 2 agents waiting. Sensitive lines in dream-written notes: Builder: removed 3, "
        "left 1 of its own." in read.text
    )
    asked, cleaned = await confirm(tools, "dreams", {"clean_notes": True})
    assert "Values the agents or the user wrote stay" in asked.text
    assert cleaned.text == (
        "Clean notes checked 2 agents and removed 3 sensitive lines dreams wrote; 1 line the agents "
        "or the user wrote stays. 1 agent at work waits for the next Clean notes."
    )
    assert writes(fake)[-1][0:2] == ("POST", "/api/dreams/notes/clean")


async def test_dreaming_is_read_changed_and_switched_per_agent_and_workspace_after_a_yes(
    tools: EaTools, fake: SettingsFake
) -> None:
    read = await tools.call("dreams", {})
    assert read.text.startswith("Nightly Dreaming is off: window 01:00 to 05:00 (no zone chosen yet)")
    assert read.text.endswith(
        "No night has been planned yet. No dream in the last 30 days. No agent or workspace is "
        "switched out of Dreaming. The trash is empty."
    )
    change = {"enabled": True, "zone": "Europe/Istanbul", "window_start": "00:30"}
    asked, changed = await confirm(tools, "dreams", change)
    assert "turns it on, sets window start to 00:30, sets zone to Europe/Istanbul." in asked.text
    assert changed.text.startswith("Nightly Dreaming is on: window 00:30 to 05:00 (Europe/Istanbul)")
    assert writes(fake)[-1] == ("PUT", "/api/dreams/settings", change)
    _, agent = await confirm(tools, "dreams", {"task": "logout", "dreaming": False})
    assert agent.text == "Switched nightly Dreaming off for Fix the logout button."
    assert writes(fake)[-1] == ("PUT", f"/api/tasks/{TASK_LOGOUT}/dreaming", {"on": False})
    _, group = await confirm(tools, "dreams", {"workspace": "client", "dreaming": True})
    assert group.text == "Switched nightly Dreaming on for the Client workspace."
    assert writes(fake)[-1] == ("PUT", "/api/workspaces/w-client/dreaming", {"on": True})
    fake.trash = [{"id": 4, "original_path": "/work/old-notes.md"}]
    assert (await tools.call("dreams", {})).text.endswith("The trash holds 1 item: 4: /work/old-notes.md.")
    _, restored = await confirm(tools, "dreams", {"restore": 4})
    assert restored.text == "Restored /work/old-notes.md."
    assert writes(fake)[-1][0:2] == ("POST", "/api/trash/4/restore")


async def test_a_dreams_unsubscribe_is_listed_and_undone_after_a_yes(
    tools: EaTools, fake: SettingsFake
) -> None:
    fake.dreams = [{"night": "2026-11-24", "state": "done", "memory_changes": 0, "cost_usd": 0.1}]
    fake.tidies = [
        {"id": 7, "label": "ci-alerts", "reason": "the release it watched shipped", "state": "applied"}
    ]
    read = await tools.call("dreams", {"task": "logout"})
    assert read.text.endswith(
        "- A dream unsubscribed it from ci-alerts (the release it watched shipped; undo id 7)"
    )
    asked, undone = await confirm(tools, "dreams", {"undo": 7})
    assert "subscribes the agent again" in asked.text
    assert undone.text == "Subscribed it again to ci-alerts."
    assert writes(fake)[-1][0:2] == ("POST", "/api/dreams/tidies/7/undo")


async def test_default_plugins_are_turned_off_but_never_added_or_turned_on(
    tools: EaTools, fake: SettingsFake
) -> None:
    assert "add_plugin" not in {spec.name for spec in SETTINGS_SPECS}
    on = await tools.call("set_plugin_enabled", {"plugin": "acme", "enabled": True, "confirmed": True})
    assert on.summary == "User only"
    assert writes(fake) == []
    asked, off = await confirm(tools, "set_plugin_enabled", {"plugin": "acme", "enabled": False})
    assert "only the user turns it back on" in asked.text
    assert off.ok
    assert writes(fake)[-1] == (
        "PATCH",
        f"/api/plugins/defaults/{fake.plugins['defaults'][0]['id']}",
        {"enabled": False},
    )


async def test_a_shared_tool_is_turned_off_and_removed_but_never_turned_on(
    tools: EaTools, fake: SettingsFake
) -> None:
    fake.shared_tools = [
        {
            "name": "invoices",
            "enabled": True,
            "needs": [{"env": "BILLING_KEY", "hosts": ["api.billing.test"]}],
        }
    ]
    on = await tools.call("set_plugin_enabled", {"plugin": "invoices", "enabled": True, "confirmed": True})
    assert on.summary == "User only"
    asked, off = await confirm(tools, "set_plugin_enabled", {"plugin": "invoices", "enabled": False})
    assert "only the user turns it back on" in asked.text
    assert off.text == "Turned the shared tool invoices off."
    assert writes(fake)[-1] == ("PATCH", "/api/shared-tools/invoices", {"enabled": False})
    asked, removed = await confirm(tools, "remove_plugin", {"plugin": "invoices"})
    assert "its code is deleted from Seti" in asked.text
    assert removed.text == "Removed the shared tool invoices."
    assert writes(fake)[-1][0:2] == ("DELETE", "/api/shared-tools/invoices")
    missing = await tools.call("remove_plugin", {"plugin": "nothing-like-it"})
    assert missing.summary.startswith("No default plugin or shared tool matches")


async def test_mcp_servers_remote_only_and_sign_in_link_only_for_connectors(
    tools: EaTools, fake: SettingsFake
) -> None:
    stdio = await tools.call("add_mcp_server", {"name": "x", "url": "u", "transport": "stdio"})
    assert stdio.summary == "Remote servers only"
    _, added = await confirm(
        tools, "add_mcp_server", {"name": "tracker", "url": "https://mcp.tracker.test/mcp"}
    )
    assert added.ok
    assert writes(fake)[-1][2] == {
        "name": "tracker",
        "scope": "user",
        "transport": "http",
        "url": "https://mcp.tracker.test/mcp",
        "headers": [],
    }
    reconnect = await tools.call("reconnect_mcp_server", {"server": "langfuse"})
    assert reconnect.text == "Checked langfuse again: it is failing: connection refused."
    http = await tools.call("start_mcp_sign_in", {"server": "langfuse"})
    assert http.summary == "Sign in from Settings"
    again = await tools.call("start_mcp_sign_in", {"server": "slack"})
    assert again.summary == "Sign in from Settings"
    connected = await tools.call("start_mcp_sign_in", {"server": "seti"})
    assert connected.text == "seti is already connected; no sign-in is needed."
    _, link = await confirm(tools, "start_mcp_sign_in", {"server": "claude.ai Gmail"})
    assert "https://claude.ai/a" in link.text


async def test_sessions_are_listed_and_imported(tools: EaTools, fake: SettingsFake) -> None:
    listed = await tools.call("list_sessions", {})
    assert listed.text.splitlines()[1] == (
        "- Fix flaky login test: web, branch fix/flaky, open PR web#12, active 2 hours ago"
    )
    asked, done = await confirm(tools, "import_sessions", {"sessions": ["flaky login"]})
    assert "This imports 1 session as agents: Fix flaky login test." in asked.text
    assert done.text == "Imported 1 session as agents: Fix flaky login test."


async def test_refreshes_resources_ea_settings_schedule_and_security(
    tools: EaTools, fake: SettingsFake
) -> None:
    await tools.call("account_status", {"refresh": True})
    await tools.call("list_mcp_servers", {"refresh": True})
    assert [p for p, _ in fake.posts()] == ["/api/account/limits/refresh", "/api/capabilities/refresh"]
    usage = await tools.call("resource_usage", {})
    assert usage.text.splitlines()[0] == (
        "CPU 23 percent busy across 8 cores, load 1.2. Memory 50 percent used (8 GB of 16 GB); "
        "swap 0 bytes used."
    )
    assert "down: Redis" in usage.text
    assert "npm test" not in usage.text
    settings = await tools.call("get_ea_settings", {})
    assert settings.text.startswith('Your wake word is off; its phrase is "Hey Seti"')
    assert (
        "Inbox relays are off and Pass tasks on is off; only the user turns them on or off" in settings.text
    )
    bad = await confirm(tools, "update_ea_settings", {"wake_phrase": "one two three four five"})
    assert not bad[1].ok
    _, on = await confirm(tools, "update_ea_settings", {"wake_enabled": True, "keep_awake_seconds": 60})
    assert on.text.startswith(
        'Done. Your wake word is on: on a call you answer after hearing "Hey Seti", and stay awake 60 '
        "seconds after the last words."
    )
    assert on.text.endswith("You address the user with no title. You listen and speak in English.")
    asked, titled = await confirm(tools, "update_ea_settings", {"form_of_address": " ma'am "})
    assert asked.text.count('You address the user as "ma\'am" now and then.') == 1
    assert titled.ok
    assert fake.ea["form_of_address"] == "ma'am"
    assert fake.ea["wake_enabled"] is True
    long = await tools.call("update_ea_settings", {"form_of_address": "x" * 21})
    assert long.summary == "Too long"
    _, cleared = await confirm(tools, "update_ea_settings", {"form_of_address": ""})
    assert "You address the user with no title." in cleared.text
    security = await tools.call("get_security_settings", {})
    assert security.text.startswith("The sandbox is on")
    assert (
        "Codex cannot start, so its agents cannot run: The program you named reports 0.1.0; this Seti "
        "needs 0.2.0. Only the user fixes it: Use Seti's own Codex 0.2.0, or name a program of that "
        "version, in Settings, Runtimes." in security.text
    )
    assert "New agents can start on: claude (opus, sonnet); gemini (gemini-4-neon)." in security.text
    assert "You cannot change them or see any secret." in security.text


async def test_the_ea_changes_its_language_by_code_or_name(tools: EaTools, fake: SettingsFake) -> None:
    asked, turkish = await confirm(tools, "update_ea_settings", {"language": "Turkish"})
    assert asked.text.count("You listen and speak in Turkish.") == 1
    assert turkish.text.endswith("You listen and speak in Turkish.")
    assert fake.ea["language"] == "tr"
    assert fake.ea["wake_phrase"] == "Hey Seti"
    same = await tools.call("update_ea_settings", {"language": "tr"})
    assert same.summary == "Nothing to change"
    _, kept = await confirm(tools, "update_ea_settings", {"keep_awake_seconds": 45})
    assert fake.ea["language"] == "tr"
    assert kept.text.endswith("You listen and speak in Turkish.")
    _, multi = await confirm(tools, "update_ea_settings", {"language": "multi"})
    assert multi.text.endswith(
        "You listen in any of your languages and answer in the one the user last used."
    )
    unknown = await tools.call("update_ea_settings", {"language": "Klingon"})
    assert unknown.summary == "Unknown language"
    assert "You can speak: English, Multilingual, Arabic" in unknown.text
    assert fake.ea["language"] == "multi"


async def test_seti_refusing_the_ea_reads_plainly(tools: EaTools, fake: SettingsFake) -> None:
    fake.fail[("POST", "/api/mcp/servers")] = (
        403,
        {"error": {"title": "Forbidden", "detail": "The EA cannot add a server; the user does that in Seti"}},
    )
    _, done = await confirm(tools, "add_mcp_server", {"name": "t", "url": "https://t.test"})
    assert not done.ok
    assert done.text == "Seti did not do it: The EA cannot add a server; the user does that in Seti"


def test_the_prompt_keeps_security_and_secrets_with_the_user() -> None:
    assert "Security is the user's alone" in SYSTEM_PROMPT
    assert "You never see a secret value." in SYSTEM_PROMPT
    assert "webhook channels (create, change, test, delete, rotate the secret" in SYSTEM_PROMPT
    assert SYSTEM_PROMPT.isascii()


async def test_the_memory_cap_is_read_for_every_agent_and_for_one_with_its_use(
    tools: EaTools, fake: SettingsFake
) -> None:
    every = await tools.call("get_memory_cap", {})
    assert every.ok
    assert "6 GB, with 1 GB swap" in every.text
    fake.processes[TASK_LOGOUT] = {"memory": [{"current_bytes": 1536 * 1024 * 1024, "oom_kills": 1}]}
    one = await tools.call("get_memory_cap", {"agent": "logout"})
    assert one.ok, one.text
    assert "the default memory cap" in one.text
    assert "uses 1.5 GB now" in one.text
    assert "1 of its processes were stopped" in one.text


async def test_the_memory_cap_changes_after_a_yes_for_every_agent_or_one(
    tools: EaTools, fake: SettingsFake
) -> None:
    asked, done = await confirm(tools, "set_memory_cap", {"cap_gb": "8", "throttle_gb": "6"})
    assert "every agent's memory cap" in asked.text
    assert done.ok, done.text
    assert writes(fake) == [
        ("PUT", "/api/resources/memory", {"high_mb": 6144, "max_mb": 8192, "swap_max_mb": 1024})
    ]
    _, own = await confirm(tools, "set_memory_cap", {"agent": "logout", "cap_gb": "2"})
    assert own.ok, own.text
    assert fake.task_memory[TASK_LOGOUT] == {"high_mb": 2048, "max_mb": 2048, "swap_max_mb": 1024}
    assert "throttled" not in own.text
    _, back = await confirm(tools, "set_memory_cap", {"agent": "logout", "default": True})
    assert back.ok, back.text
    assert fake.task_memory == {}
    nothing = await tools.call("set_memory_cap", {"agent": "logout"})
    assert not nothing.ok
    _, refused = await confirm(tools, "set_memory_cap", {"cap_gb": "2", "throttle_gb": "3"})
    assert not refused.ok
    assert "cannot be above" in refused.text


async def test_the_memory_cap_read_carries_the_cpu_cap_and_what_an_agent_uses(
    tools: EaTools, fake: SettingsFake
) -> None:
    every = await tools.call("get_memory_cap", {})
    assert "Every agent's CPU cap is 3 cores of this machine's 8 cores." in every.text
    fake.cpu = {**fake.cpu, "cap": {"quota_percent": None}, "enforced": False}
    off = await tools.call("get_memory_cap", {})
    assert "Agents have no CPU cap and may use all 8 cores of this machine." in off.text
    assert "This machine cannot enforce a CPU cap." in off.text
    fake.task_cpu[TASK_LOGOUT] = {"quota_percent": 150}
    fake.processes[TASK_LOGOUT] = {
        "memory": [],
        "cpu": [{"usage_percent": 149.6, "throttled_now": True, "nr_throttled": 40}],
    }
    one = await tools.call("get_memory_cap", {"agent": "logout"})
    assert one.ok, one.text
    assert "It has its own CPU cap: 1.5 cores." in one.text
    assert "It uses 1.5 cores now, held at its CPU cap so it runs slower." in one.text
    fake.processes[TASK_LOGOUT] = {"memory": [], "cpu": [{"usage_percent": 20, "throttled_now": False}]}
    calm = await tools.call("get_memory_cap", {"agent": "logout"})
    assert "It uses 0.2 cores now." in calm.text


async def test_the_cpu_cap_changes_after_a_yes_for_every_agent_or_one(
    tools: EaTools, fake: SettingsFake
) -> None:
    asked, done = await confirm(tools, "set_memory_cap", {"cpu_cores": "2.5"})
    assert "every agent a CPU cap of 2.5 cores" in asked.text
    assert done.ok, done.text
    assert writes(fake) == [("PUT", "/api/resources/cpu", {"quota_percent": 250})]
    _, off = await confirm(tools, "set_memory_cap", {"agent": "logout", "cpu_cores": "off"})
    assert off.ok, off.text
    assert fake.task_cpu[TASK_LOGOUT] == {"quota_percent": None}
    assert "no CPU cap" in off.text
    _, back = await confirm(tools, "set_memory_cap", {"agent": "logout", "cpu_default": True})
    assert back.ok, back.text
    assert fake.task_cpu == {}
    _, reset = await confirm(tools, "set_memory_cap", {"cpu_default": True})
    assert reset.ok, reset.text
    assert fake.cpu["cap"] == CPU_DEFAULTS
    both = await tools.call("set_memory_cap", {"cap_gb": "8", "cpu_cores": "2"})
    assert not both.ok
    bad = await tools.call("set_memory_cap", {"cpu_cores": "lots"})
    assert not bad.ok
    _, refused = await confirm(tools, "set_memory_cap", {"cpu_cores": "16"})
    assert not refused.ok
    assert "cannot be above" in refused.text


async def test_the_memory_cap_read_says_how_agents_compact(tools: EaTools, fake: SettingsFake) -> None:
    every = await tools.call("get_memory_cap", {})
    assert "compacts on its own at the point Claude Code picks" in every.text
    fake.processes[TASK_LOGOUT] = {"memory": []}
    fake.task_compact[TASK_LOGOUT] = {
        "auto": True,
        "window_k": 200,
        "threshold_pct": 70,
        "instructions": "Keep the files changed.",
    }
    one = await tools.call("get_memory_cap", {"agent": "logout"})
    assert one.ok, one.text
    assert "By its own rule, its conversation compacts on its own against a 200k token window" in one.text
    assert 'at 70% of it, keeping "Keep the files changed."' in one.text


async def test_compaction_changes_after_a_yes_for_every_agent_or_one(
    tools: EaTools, fake: SettingsFake
) -> None:
    args = {"compact_window_k": 200, "compact_instructions": "Keep open decisions."}
    asked, done = await confirm(tools, "set_memory_cap", args)
    assert "every agent compact on its own against a 200k token window" in asked.text
    assert done.ok, done.text
    rule = {"auto": True, "window_k": 200, "threshold_pct": None, "instructions": "Keep open decisions."}
    assert writes(fake) == [("PUT", "/api/compact", rule)]
    _, own = await confirm(tools, "set_memory_cap", {"agent": "logout", "auto_compact": False})
    assert own.ok, own.text
    assert fake.task_compact[TASK_LOGOUT] == {**rule, "auto": False}
    assert "compacts only on /compact" in own.text
    _, back = await confirm(tools, "set_memory_cap", {"agent": "logout", "compact_default": True})
    assert back.ok, back.text
    assert fake.task_compact == {}
    _, reset = await confirm(tools, "set_memory_cap", {"compact_default": True})
    assert reset.ok, reset.text
    assert fake.compact["rule"] == COMPACT_DEFAULTS
    both = await tools.call("set_memory_cap", {"cap_gb": "8", "auto_compact": False})
    assert not both.ok
    _, refused = await confirm(tools, "set_memory_cap", {"compact_window_k": 0, "compact_at_pct": 70})
    assert not refused.ok
    assert "only to a window you set" in refused.text


async def test_storage_overview_is_read_from_resource_usage(tools: EaTools) -> None:
    read = await tools.call("resource_usage", {"storage": True})
    assert read.text.splitlines() == [
        "Agents' folders and orphans take 40 GB; Clean could free 9 GB of rebuildable folders.",
        "The nightly clean freed 31 GB this week: Fix the logout button 29 GB.",
        "The disk holding Seti's data and the agents' work has 42 GB free of 500 GB, losing about 14 GB "
        "a day; full in about 3 days. Docker holds 128 GB of it. It is filling up.",
        "The disk holding PostgreSQL has 70 GB free of 120 GB.",
        "Docker takes 128 GB: images 90 GB, build cache 30 GB, containers 2 GB, volumes 6 GB, measured "
        "5 minutes ago. Pruning its unused images and build cache would free 108 GB; only the user "
        "prunes, in Settings, Storage. 1 image it removes was built here and cannot be downloaded again.",
        "Largest agents: Fix the logout button at least 30 GB, 9 GB rebuildable, 1 clone it made "
        "(idle, last active 2 hours ago).",
        "1 orphan folder no agent owns, 3 GB in all. 1 of them stays when orphans are removed, such as "
        "/home/u/work/old-clone because it has 2 commit(s) that are not pushed. Only the user removes "
        "orphans, in Settings, Storage.",
        "The automatic clean is off; only the user turns it on.",
        "The nightly clean runs between 01:00 and 05:00. It leaves out Fix the logout button (with its "
        "workspace); only the user changes that.",
        "The last good backup was 3 hours ago, 48 MB in /mnt/backup/seti.",
    ]


async def test_resource_usage_states_the_memory_floor_and_the_agents_waiting_for_memory(
    tools: EaTools, fake: SettingsFake
) -> None:
    memory = {
        "under": True,
        "since": "2026-09-27T11:00:00.000Z",
        "available_bytes": 2_000_000_000,
        "total_bytes": 32_000_000_000,
        "floor_bytes": 3_200_000_000,
        "clear_bytes": 3_840_000_000,
        "waiting": [{"id": TASK_LOGOUT, "title": "Fix the logout button"}],
    }
    fake.system = {"canary": None, "memory": memory}
    lines = (await tools.call("resource_usage", {})).text.splitlines()
    assert (
        "Available memory is under Seti's floor: 2 GB free, needs 3.8 GB. New turns wait and start by "
        "themselves once it is back; running turns go on."
    ) in lines
    assert (
        "1 agent waits for memory and continues by itself, the user's turns first: Fix the logout button."
        in lines
    )
    fake.system = {
        "canary": None,
        "memory": {**memory, "under": False, "available_bytes": 20_000_000_000, "waiting": []},
    }
    calm = (await tools.call("resource_usage", {})).text.splitlines()
    assert "Seti's memory floor is 3.2 GB; 20 GB is available." in calm
    assert not any("waits for memory" in line for line in calm)


async def test_resource_usage_states_the_backup_line_and_what_to_check(
    tools: EaTools, fake: SettingsFake
) -> None:
    usage = await tools.call("resource_usage", {})
    assert usage.text.splitlines()[-1] == "The last good backup was 3 hours ago, 48 MB in /mnt/backup/seti."
    fake.backup = {
        **BACKUP,
        "level": "warning",
        "folder": "/home/u/.seti/backups",
        "same_disk": True,
        "last_run": {"ok": False, "reason": "ENOSPC: no space left on device"},
        "reasons": [
            "The last backup failed: ENOSPC: no space left on device",
            "The backup folder is on the same disk as the data",
        ],
    }
    warned = (await tools.call("resource_usage", {})).text.splitlines()[-1]
    assert warned == (
        "The last good backup was 3 hours ago, 48 MB in /mnt/backup/seti. Backups go to "
        "/home/u/.seti/backups. To check: The last backup failed: ENOSPC: no space left on device; "
        "The backup folder is on the same disk as the data."
    )
    fake.backup = {**BACKUP, "level": "waiting", "last_good": None}
    assert (await tools.call("resource_usage", {})).text.splitlines()[-1] == (
        "No backup yet. Backups go to /mnt/backup/seti."
    )
    fake.backup = {**BACKUP, "level": "off", "last_good": None}
    assert (await tools.call("resource_usage", {})).text.splitlines()[-1] == (
        "Backups are off: Seti takes none until SETI_BACKUP_PUBLIC_KEY is set in seti.env."
    )


async def test_the_backup_folder_changes_through_set_auto_archive_on_the_users_yes(
    tools: EaTools, fake: SettingsFake
) -> None:
    asked, done = await confirm(tools, "set_auto_archive", {"backup_folder": "/srv/disk2/seti"})
    assert "Backups go to /srv/disk2/seti from the next run instead of /mnt/backup/seti." in asked.text
    assert done.text == "Backups go to /srv/disk2/seti from the next run."
    assert writes(fake) == [("PUT", "/api/storage/backup", {"folder": "/srv/disk2/seti"})]
    same = await tools.call("set_auto_archive", {"backup_folder": "/srv/disk2/seti"})
    assert same.summary == "Nothing to change"
    _, refused = await confirm(tools, "set_auto_archive", {"backup_folder": "relative/path"})
    assert not refused.ok
    assert "absolute path" in refused.text


def storage_with_floor(floor: dict[str, Any]) -> dict[str, Any]:
    """The storage overview with the disk floor in its health."""
    health = STORAGE["health"]
    assert isinstance(health, dict)
    return {**STORAGE, "health": {**health, "floor": floor}}


async def test_the_storage_read_states_the_disk_floor_the_waiting_agents_and_the_reserve(
    tools: EaTools, fake: SettingsFake
) -> None:
    disk = {
        "path": "/srv",
        "holds": ["data", "work"],
        "free_bytes": 8_000_000_000,
        "floor_bytes": 25_000_000_000,
        "clear_bytes": 30_000_000_000,
        "critical_bytes": 12_500_000_000,
    }
    floor = {
        "under": True,
        "since": "2026-09-27T11:00:00.000Z",
        "disk": disk,
        "waiting": [{"id": TASK_LOGOUT, "title": "Fix the logout button"}],
        "reserve": {
            "state": "released",
            "bytes": 2_000_000_000,
            "path": "/r",
            "why": "Free space fell to 4 GB",
        },
    }
    fake.storage = storage_with_floor(floor)
    lines = (await tools.call("resource_usage", {"storage": True})).text.splitlines()
    assert (
        "The disk holding Seti's data and the agents' work is under Seti's floor: 8 GB free, floor 25 GB. "
        "Seti starts no new turn, agent, clone, worktree, dream or index job until it is back over 30 GB; "
        "running turns go on."
    ) in lines
    assert (
        "1 agent waits for disk space and continues by itself once it is back: Fix the logout button."
        in lines
    )
    assert (
        "The database reserve is not in place: Free space fell to 4 GB. Seti makes it again once the "
        "disk has room."
    ) in lines
    kept = {**floor, "under": False, "waiting": [], "reserve": {"state": "kept", "bytes": 2_000_000_000}}
    fake.storage = storage_with_floor({**kept, "disk": {**disk, "free_bytes": 60_000_000_000}})
    calm = (await tools.call("resource_usage", {"storage": True})).text.splitlines()
    assert (
        "Seti's disk floor is 25 GB on the disk holding Seti's data and the agents' work, which has "
        "60 GB free." in calm
    )
    assert "Seti keeps a 2 GB reserve beside PostgreSQL's data and deletes it if that disk runs out." in calm


async def test_an_agent_root_is_read_as_one_row_with_its_split_and_quota(
    tools: EaTools, fake: SettingsFake
) -> None:
    rooted = {
        "task_id": TASK_LOGOUT,
        "title": "Fix the logout button",
        "state": "idle",
        "last_activity": "2026-09-27T10:00:00.000Z",
        "size": {"bytes": 30_000_000_000, "files": 400_000, "capped": False},
        "rebuildable_bytes": 2_000_000_000,
        "folders": [{"kind": "root", "path": "/home/u/.seti/agents/a1", "size": None, "owned": True}],
        "root": {
            "path": "/home/u/.seti/agents/a1",
            "size": {"bytes": 30_000_000_000, "files": 400_000, "capped": False},
            "rebuildable_bytes": 12_000_000_000,
            "over_quota": True,
            "biggest": [
                {"path": "rw/work/widget", "bytes": 15_000_000_000},
                {"path": "rw/home", "bytes": 9_000_000_000},
            ],
        },
    }
    fake.storage = {**STORAGE, "agents": [rooted]}
    lines = (await tools.call("resource_usage", {"storage": True})).text.splitlines()
    assert (
        "Largest agents: Fix the logout button 30 GB, 12 GB of it rebuildable and 18 GB to keep "
        "(idle, last active 2 hours ago)."
    ) in lines
    assert (
        "Over the 25 GB soft quota per agent root: Fix the logout button, biggest rw/work/widget (15 GB) "
        "and rw/home (9 GB). Each is told at its next turn; nothing stops it."
    ) in lines
    assert not any(line.startswith("Clones older than a week") for line in lines)


async def test_the_clones_an_agent_alone_can_clear_are_read_with_why_each_stays(
    tools: EaTools, fake: SettingsFake
) -> None:
    keeper = {
        "task_id": TASK_LOGOUT,
        "title": "Fix the logout button",
        "state": "idle",
        "last_activity": "2026-09-27T10:00:00.000Z",
        "size": {"bytes": 3_000_000_000, "files": 40_000, "capped": False},
        "rebuildable_bytes": 0,
        "folders": [],
        "stale_clones": [
            {
                "path": "rw/work/a/widget",
                "kept": "uncommitted changes",
                "born_at": "2026-09-01T00:00:00.000Z",
            },
            {"path": "rw/work/b", "kept": "3 unpushed commits", "born_at": "2026-09-02T00:00:00.000Z"},
            {"path": "rw/tmp/c", "kept": "no pull request", "born_at": "2026-09-03T00:00:00.000Z"},
            {"path": "rw/work/d", "kept": "open pull request", "born_at": "2026-09-04T00:00:00.000Z"},
        ],
        "stale_clone_count": 9,
    }
    fake.storage = {**STORAGE, "agents": [keeper]}
    lines = (await tools.call("resource_usage", {"storage": True})).text.splitlines()
    assert (
        "Clones older than a week only their agent can clear: Fix the logout button 9, such as "
        "rw/work/a/widget (uncommitted changes), rw/work/b (3 unpushed commits) and rw/tmp/c "
        "(no pull request). Each agent reads its own list; the nightly clean leaves them."
    ) in lines


async def test_a_running_orphan_removal_is_read_with_its_progress(tools: EaTools, fake: SettingsFake) -> None:
    fake.storage = {
        **STORAGE,
        "removal": {
            "total": 136,
            "done": 80,
            "removed": 78,
            "freed_bytes": 4_000_000_000,
            "unsized": 0,
            "refused": [{"path": "/home/u/work/kept", "reason": "it has uncommitted changes"}],
            "pending": [],
            "started_at": "2026-09-27T11:58:00.000Z",
            "finished_at": None,
        },
    }
    read = await tools.call("resource_usage", {"storage": True})
    assert "The user is removing 136 orphans: 80 done, 4 GB freed so far, 1 stayed." in read.text.splitlines()


async def test_an_agents_tree_is_read_with_sizes_and_git(tools: EaTools) -> None:
    read = await tools.call("resource_usage", {"agent": "logout button", "path": "logout"})
    assert read.text.splitlines() == [
        "Folders of Fix the logout button:",
        "logout: at least 3 GB, 3 entries.",
        "- node_modules/: 900 MB, 12000 files, rebuildable",
        "- app/: at least 2 GB, 30 files, git on main, 2 changed files, 1 ahead",
        "- notes.md: 2 KB",
    ]
    missing = await tools.call("resource_usage", {"agent": "logout button", "path": "Nowhere/x"})
    assert missing.text == "No root of that agent is called that; its roots: logout and Workspace."


async def test_clean_asks_first_and_removes_exactly_the_planned_folders(
    tools: EaTools, fake: SettingsFake
) -> None:
    asked, done = await confirm(tools, "run_archive_sweep", {"clean_agent": "logout button"})
    assert "removes 2 rebuildable folders of Fix the logout button, freeing about 900 MB" in asked.text
    assert done.text == (
        "Cleaned 1 rebuildable folder of Fix the logout button, freeing 900 MB. Kept 1 folder: "
        "/home/u/work/logout/app/dist because process 7 works in it."
    )
    posts = [w for w in writes(fake) if w[0] == "POST"]
    assert posts == [
        (
            "POST",
            f"/api/storage/agents/{TASK_LOGOUT}/clean",
            {"dirs": [t["dir"] for t in CLEAN_TARGETS], "confirm": True},
        )
    ]


async def test_clean_reports_a_refused_or_empty_plan(tools: EaTools, fake: SettingsFake) -> None:
    fake.clean_plan = {
        **CLEAN_PLAN,
        "refused": 'Agent "Fix the logout button" is running; Clean waits until it stops',
    }
    refused = await tools.call("run_archive_sweep", {"clean_agent": "logout button"})
    assert (
        refused.text == 'Not cleaned: Agent "Fix the logout button" is running; Clean waits until it stops.'
    )
    fake.clean_plan = {**CLEAN_PLAN, "targets": [], "bytes": 0}
    empty = await tools.call("run_archive_sweep", {"clean_agent": "logout button"})
    assert empty.text == "Fix the logout button has no rebuildable folder to clean."
    assert not [w for w in writes(fake) if w[0] == "POST"]


def test_offered_models_mark_the_users_own_endpoint() -> None:
    offers = [{"runtime": "codex", "models": [{"id": "gpt-5.5"}, {"id": "custom:onprem", "custom": True}]}]
    assert offered_words(offers) == (
        "New agents can start on: codex (gpt-5.5, custom:onprem "
        "(the user's own endpoint, not proven by Seti)). "
    )
