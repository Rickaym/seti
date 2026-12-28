"""A request said in a few spoken words, from Seti's own fields: never the agent's description."""

import json
import re
import shlex
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any, Literal

from loguru import logger

from seti_ea.speech import GithubKind, speakable
from seti_ea.toolkit import dicts

Kind = Literal["call", "plan", "question", "secret", "access"]
# How the short line ends: a plain yes, an either-or that needs the side's own word, or no question.
Asks = Literal["yes", "word", "none"]

# Seti's EA_READ_BACK_CHARS: a longer call is allowed in Seti only.
READ_BACK_CHARS = 600
# What a call does when its own fields defeat the words below; it is never the whole effect.
UNCLEAR = "do something Seti cannot put in a few words"
NAME_CHARS = 40
TITLE_CHARS = 60
PROMPT_WORDS = 20
# The duration Seti's plain words read past in a bare `timeout <duration>` (PERM-19).
TIMEOUT_DURATION = re.compile(r"\d{1,6}(\.\d{1,3})?[smhd]?")
# Push options that take the next word, and those that change nothing a push updates.
PUSH_PAIRED = frozenset({"-o", "--push-option", "--repo", "--receive-pack", "--exec"})
PUSH_PLAIN = frozenset({"-u", "--set-upstream", "-q", "--quiet", "-v", "--verbose", "--progress"})
# A push alone: no assignment, wrapper, git option or second line, and nothing the shell expands.
BARE_PUSH = re.compile(
    rf"\s*(?:timeout[ \t]+{TIMEOUT_DURATION.pattern}[ \t]+)?git[ \t]+push(?:[ \t]+[\w./:@'\"-]+)*\s*"
)
# One branch by name, or one pushed as another; a source of only zeros deletes the branch instead.
PUSH_BRANCH = re.compile(r"(?!HEAD$)[\w./-]+(:[\w./-]+)?")
PUSH_DELETE = re.compile(r"\+?(?:0{40}(?:0{24})?)?:")
# Seti's reason for a write outside: "Push to acme/web, outside your organisations", a host first off GitHub.
OUTSIDE = re.compile(
    r"(?:Fork|Review|[A-Z][a-z ]* (?:to|on|into)) "
    r"(?:([\w-]*\.[\w.-]*)/)?([\w~-]+)(?:/([\w.~-]+))?, outside your organisations"
)
UNPLACED = "a repository Seti cannot tell is yours"
OUTWARD_WORDS = frozenset(
    {"send", "post", "reply", "comment", "email", "mail", "message", "publish", "review", "draft", "schedule"}
)
READ_WORDS = frozenset({"get", "list", "read", "search", "find", "fetch", "view", "show", "lookup"})
BODY_KEYS = ("text", "message", "body", "content", "comment")
# The send and reaction tools of the slack-mcp-server package, whose server the user may name freely.
SLACK_CLIENT_TOOLS = frozenset({"conversations_add_message", "reactions_add", "reactions_remove"})
SLACK_SEND = re.compile(
    r"^(?:(?P<verb>Send|Draft|Schedule) (?:a )?(?P<dm>DM )?to|(?P<dm2>DM) to) (?P<place>.+?)"
    r"(?P<thread>, in a thread)?(?: \(name seen [\d-]+\))?: "
)
GH_TEXT = {
    ("pr", "create"): "open a pull request",
    ("pr", "comment"): "comment on a pull request",
    ("pr", "review"): "review a pull request",
    ("pr", "edit"): "edit a pull request",
    ("issue", "create"): "open an issue",
    ("issue", "comment"): "comment on an issue",
    ("issue", "edit"): "edit an issue",
    ("release", "create"): "publish a release",
}
GH_PLAIN = {
    ("pr", "merge"): "merge a pull request",
    ("pr", "close"): "close a pull request",
    ("issue", "close"): "close an issue",
}


@dataclass(frozen=True)
class Pending:
    """One request that holds an agent, as the EA announces it on a call."""

    id: str
    kind: Kind
    task_id: str
    title: str
    gist: str
    asks: Asks
    digest: str = ""
    created_at: str = ""
    timeout_at: str = ""
    # The gist as the model reads it, an email's outside words left out for outside_text to give.
    told: str = ""

    @property
    def answerable(self) -> bool:
        """The user may allow or deny it by voice on the line that announces it."""
        return self.kind in ("call", "plan") and self.asks != "none"


def spoken(text: object, limit: int = NAME_CHARS) -> str:
    """Agent or code-host text as a few plain words: no symbols, ids or URLs survive."""
    words = re.sub(r"https?://\S+", " ", str(text))
    words = re.sub(r"[/_\-:#@]+", " ", words)
    words = " ".join(re.sub(r"[^\w .,'&]", " ", words).split())
    return words[:limit].rsplit(" ", 1)[0] if len(words) > limit else words


def _repo(text: str) -> str:
    """`owner/repo` as "the repo repo"; empty when there is none."""
    name = text.strip().rstrip(",").split("/")[-1].removesuffix(".git")
    return f"the {spoken(name)} repo" if name else ""


def _reaches(request: Mapping[str, Any]) -> tuple[str, bool]:
    """The repository a call writes to in words, and whether they name it and nothing else."""
    reason = str(request.get("reason") or "")
    found = OUTSIDE.match(reason)
    if found:
        host, owner, name = found.groups()
        repo = f"{spoken(owner)}'s {spoken(name.removesuffix('.git'))} repo" if name else spoken(owner)
        more = reason[found.end() :].startswith(";")
        place = f"{repo}{f' on {spoken(host)}' if host else ''}, outside your organisations"
        return f"{place}{', and elsewhere' if more else ''}", bool(name) and not more
    if UNPLACED in reason or ", outside your organisations" in reason:
        return UNPLACED, False
    prs = dicts(request.get("prs"))
    repo = _repo(str(prs[0].get("repo", ""))) if prs else ""
    return repo, bool(repo)


def _input(request: Mapping[str, Any]) -> dict[str, Any]:
    try:
        value = json.loads(str(request.get("input") or ""))
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def _place(place: str) -> str:
    if place.startswith("#"):
        return f"the {spoken(place[1:])} Slack channel"
    if "name not known" in place:
        return (
            "a channel Seti cannot name yet"
            if place.startswith("channel")
            else "someone Seti cannot name yet"
        )
    return spoken(place)


def _slack(summary: str) -> str | None:
    found = SLACK_SEND.match(summary)
    if found is None:
        return None
    verb = (found["verb"] or "send").lower()
    where = _place(found["place"])
    if found["thread"]:
        return f"{verb} a Slack reply in a thread with {where}"
    return f"{verb} a Slack message to {where}"


def _unwrapped(seg: list[str]) -> list[str]:
    """The command one bare `timeout <duration>` runs, as Seti reads it; the words as they are else."""
    if len(seg) > 2 and seg[0] == "timeout" and TIMEOUT_DURATION.fullmatch(seg[1]):
        return seg[2:]
    return seg


def _segments(command: str) -> list[list[str]]:
    try:
        tokens = shlex.split(command, posix=True)
    except ValueError:
        tokens = command.split()
    segments: list[list[str]] = [[]]
    for token in tokens:
        if token in ("&&", "||", ";", "|"):
            segments.append([])
        else:
            segments[-1].append(token)
    commands = ([t for t in seg if not re.match(r"^\w+=", t)] for seg in segments)
    return [_unwrapped(command) for command in commands if command]


def _refs(refs: list[str]) -> str:
    """The branches a push names, all of them or the first three and how many more."""
    named = [spoken(ref.split(":")[-1].removeprefix("+").removeprefix("refs/heads/")) for ref in refs]
    if len(named) < 2:
        return f"the {named[0]} branch" if named and named[0] else "its branch"
    names = [name or "unnamed" for name in named]
    if len(names) > 3:
        return f"the {', '.join(names[:3])} and {len(names) - 3} more branches"
    return f"the {', '.join(names[:-1])} and {names[-1]} branches"


def _push(args: list[str], request: Mapping[str, Any]) -> tuple[str, bool]:
    """A push in words, and whether they state its whole effect: one branch and its repo, no force."""
    options = [a for a in args if a.startswith("-")]
    places = [
        a for i, a in enumerate(args) if a not in options and (i == 0 or args[i - 1] not in PUSH_PAIRED)
    ]
    refs = places[1:]
    short = "".join(a for a in options if not a.startswith("--"))
    force = "f" in short or any(a.startswith("--force") for a in options) or any(r[:1] == "+" for r in refs)
    removes = "d" in short or "--delete" in options
    deleted = [ref for ref in refs if removes or PUSH_DELETE.match(ref)]
    pushed = [ref for ref in refs if ref not in deleted]
    repo, placed = _reaches(request)
    verb = "force-push" if force else "push"
    said = [f"{verb} {_refs(pushed)}"] if pushed or not (deleted or removes) else []
    if deleted or removes:
        said.append(f"delete {_refs(deleted)}")
    where = f" {'to' if len(said) == 1 and not (deleted or removes) else 'on'} {repo}" if repo else ""
    one = len(refs) == 1 and PUSH_BRANCH.fullmatch(refs[0]) is not None
    known = all(option in PUSH_PLAIN for option in options)
    return f"{' and '.join(said)}{where}", one and known and not deleted and placed


def _gh(args: list[str], request: Mapping[str, Any]) -> tuple[str, bool]:
    pair = (args[0], args[1]) if len(args) > 1 else (args[0] if args else "", "")
    repo, _ = _reaches(request)
    on = f" on {repo}" if repo else ""
    if pair in GH_TEXT:
        return f"{GH_TEXT[pair]}{on}", True
    if pair in GH_PLAIN:
        return f"{GH_PLAIN[pair]}{on}", False
    if args and args[0] == "api":
        return "write through the GitHub API", True
    return f"run gh {spoken(' '.join(args[:2]))}".strip(), False


def _shell(command: str, request: Mapping[str, Any]) -> tuple[str, bool, bool]:
    """What a shell command does in words, whether it sends text outward, and whether it is plain.

    Only a lone push whose words name its repo and branch is plain; any other command is read first.
    """
    segments = _segments(command)
    for seg in segments:
        program = seg[0].rsplit("/", 1)[-1]
        if program == "git" and len(seg) > 1 and seg[1] == "push":
            gist, plain = _push(seg[2:], request)
            return gist, False, plain and BARE_PUSH.fullmatch(command) is not None
        if program == "gh":
            gist, outward = _gh(seg[1:], request)
            return gist, outward, False
    seg = segments[0] if segments else [""]
    program = spoken(seg[0].rsplit("/", 1)[-1], 20)
    sub = seg[1] if len(seg) > 1 and re.fullmatch(r"[a-z][a-z-]{1,14}", seg[1]) else ""
    if program == "rm":
        return "delete files", False, False
    return (f"run {program} {spoken(sub)}".strip() if program else "run a command"), False, False


def _mcp(tool: str) -> tuple[str, bool]:
    _, server, *rest = tool.split("__")
    words = spoken(" ".join(rest)).lower()
    names = set(words.split())
    outward = bool(names & OUTWARD_WORDS) and not names & READ_WORDS
    return f"use {spoken(server)} to {words}", outward


def _file(tool: str, inputs: Mapping[str, Any]) -> str:
    path = str(inputs.get("file_path") or inputs.get("notebook_path") or inputs.get("path") or "")
    name = spoken(path.rsplit("/", 1)[-1]) or "a file"
    if tool in ("Read", "Glob", "Grep", "LS"):
        return f"read {name}"
    return f"{'write' if tool == 'Write' else 'edit'} {name}"


READS = ("Read", "Glob", "Grep", "LS")
EDITS = ("Edit", "Write", "MultiEdit", "NotebookEdit")


def _text(value: object) -> str:
    return value if isinstance(value, str) and value.strip() else ""


def _email(request: Mapping[str, Any]) -> Mapping[str, Any]:
    plain = request.get("plain")
    email = plain.get("email") if isinstance(plain, dict) else None
    return email if isinstance(email, dict) else {}


def _own_subject(email: Mapping[str, Any]) -> str:
    """The subject the call sets itself; a reply's "Re:" and its thread's subject is not one."""
    subject, thread = _text(email.get("subject")), _text(email.get("thread"))
    return "" if thread and subject == f"Re: {thread}" else subject


def outside_text(request: Mapping[str, Any]) -> list[tuple[str, str, str]]:
    """The words in an email's request that are not Seti's: what each is, the text, who wrote it."""
    email = _email(request)
    thread, subject = _text(email.get("thread")), _own_subject(email)
    found = [("the thread's subject", thread, "the email"), ("the subject it sets", subject, "the agent")]
    return [(label, text, source) for label, text, source in found if text]


def _email_words(lines: list[str], email: Mapping[str, Any], fenced: bool) -> None:
    """After the recipients: the thread an email answers, then the subject it sets of its own.

    Spoken, the thread's subject is marked as its sender's words; for the model, both stay out of
    the line and follow it as data.
    """
    thread, subject = _text(email.get("thread")), _own_subject(email)
    if thread:
        said = spoken(thread, TITLE_CHARS).replace(".", ",")
        lines[-1] += (
            ", in the thread named below"
            if fenced
            else f", in the thread titled, in its sender's words, '{said}'"
        )
    if subject:
        lines[-1] += ", with the subject below" if fenced else f", subject '{spoken(subject, TITLE_CHARS)}'"


def slack_call(request: Mapping[str, Any]) -> bool:
    """The held call is a Slack one, so a #name in its words is a Slack channel."""
    tool = str(request.get("tool_name") or "")
    return "slack" in tool.casefold() or tool.rsplit("__", 1)[-1] in SLACK_CLIENT_TOOLS


PULL_WORDS = re.compile(r"\bgh\s+pr\b|/pulls?\b|pull_?request|merge_pull", re.IGNORECASE)
ISSUE_WORDS = re.compile(r"\bgh\s+issue\b|/issues\b|_issue\b|\bissue_", re.IGNORECASE)


def github_kind(request: Mapping[str, Any]) -> GithubKind | None:
    """What a numbered reference in the call's words is: a pull request, an issue, or not known."""
    if dicts(request.get("prs")):
        return "pull request"
    said = f"{request.get('tool_name') or ''} {request.get('summary') or ''}"
    if PULL_WORDS.search(said):
        return "pull request"
    return "issue" if ISSUE_WORDS.search(said) else None


def _facts(plain: Mapping[str, Any], slack: bool) -> str:
    """Seti's facts on the request, without the one that quotes the message an email answers.

    A send's format, such as Plain text, is for the page's muted line, never for speech.
    """
    note = _text(plain.get("note"))
    email = plain.get("email")
    answered = _text(email.get("answered")) if isinstance(email, dict) else ""
    if answered and note.startswith(answered):
        note = note.removeprefix(answered).removeprefix(". ")
    return f" ({spoken(speakable(note, slack=slack), TITLE_CHARS)})" if note else ""


def plain_words(request: Mapping[str, Any], *, fenced: bool = False) -> str | None:
    """Seti's plain words for the whole command, with the PR's title and facts; None without them.

    With `fenced`, an email's words that are not Seti's stay out, for `outside_text` to give as data.
    """
    plain = request.get("plain")
    actions = dicts(plain.get("actions")) if isinstance(plain, dict) else []
    if not isinstance(plain, dict) or not actions:
        return None
    slack = slack_call(request)
    github = github_kind(request)
    lines = []
    for action in actions:
        text = speakable(str(action.get("text") or ""), slack=slack, github=github)
        title = action.get("title")
        named = f", '{spoken(title, TITLE_CHARS)}'" if isinstance(title, str) and title else ""
        lines.append(f"{text[:1].lower()}{text[1:]}{named}")
    email = plain.get("email")
    if isinstance(email, dict) and lines:
        _email_words(lines, email, fenced)
    facts = _facts(plain, slack)
    others = plain.get("others")
    rest = (
        f", and {others} other step{'' if others == 1 else 's'}"
        if isinstance(others, int) and others > 0
        else ""
    )
    return f"{', then '.join(lines)}{rest}{facts}"


def call_gist(request: Mapping[str, Any], *, fenced: bool = False) -> tuple[str, bool, bool]:
    """`_described`, or `UNCLEAR` for a call it fails on, so one request never hides the others."""
    try:
        return _described(request, fenced=fenced)
    except Exception as e:
        logger.debug(f"EA cannot describe request {request.get('id')}: {type(e).__name__}")
        return UNCLEAR, True, False


def _described(request: Mapping[str, Any], *, fenced: bool) -> tuple[str, bool, bool]:
    """What a held call does in a few words, whether it sends text outward, and whether it is plain.

    Plain means the words state the whole effect, so a bare yes may allow it: Seti's plain words for
    a command that sends no text and that Seti marks quick, a push naming its repo and branch, an
    edit naming its file, or a read. Anything else is read to the user first. With `fenced`, an
    email's words that are not Seti's stay out of the gist, as in `plain_words`.
    """
    tool = str(request.get("tool_name") or "")
    inputs = _input(request)
    said = plain_words(request, fenced=fenced) if tool.startswith("mcp__") else None
    if said is not None:
        plain = request.get("plain") or {}
        sends = plain.get("sends") is True
        return said, sends, plain.get("quick") is True and not sends
    slack = _slack(str(request.get("summary") or ""))
    if slack is not None:
        return slack, True, False
    if tool == "Bash":
        command = str(inputs.get("command") or request.get("summary") or "")
        said = plain_words(request, fenced=fenced)
        gist, outward, plain = _shell(command, request)
        if said is None:
            return gist, outward, plain
        quick = (request.get("plain") or {}).get("quick") is True
        outside = OUTSIDE.match(str(request.get("reason") or "")) is not None
        where = ", outside your organisations" if outside else ""
        return f"{said}{where}", outward, quick and not outward
    if tool.startswith("mcp__"):
        gist, outward = _mcp(tool)
        return gist, outward, False
    if tool in READS:
        return _file(tool, inputs), False, True
    if tool in EDITS:
        gist = _file(tool, inputs)
        return gist, False, not gist.endswith("a file")
    if tool == "WebFetch":
        host = re.sub(r"^https?://([^/]+).*$", r"\1", str(inputs.get("url") or ""))
        return f"fetch a page from {host or 'the web'}", False, False
    if tool == "WebSearch":
        return "search the web", False, True
    return f"use {spoken(tool) or 'a tool'}", False, False


def whole(request: Mapping[str, Any]) -> bool:
    """The call's input is whole and short enough for the EA to read back and allow."""
    text = str(request.get("input") or "")
    try:
        json.loads(text)
    except (ValueError, RecursionError):
        return False
    return len(" ".join(text.split())) <= READ_BACK_CHARS


def body_of(request: Mapping[str, Any]) -> str | None:
    """The text an outward call sends, such as a Slack message's; None when it has none."""
    inputs = _input(request)
    return next((str(inputs[k]) for k in BODY_KEYS if isinstance(inputs.get(k), str) and inputs[k]), None)


def _wants(gist: str, request: Mapping[str, Any]) -> str:
    again = " again" if request.get("kind") == "repeat" else ""
    if not whole(request):
        return f"wants to {gist}{again}; it is too long to read out, so it waits for you in Seti"
    return f"wants to {gist}{again}"


def _call(request: Mapping[str, Any]) -> Pending:
    if request.get("tool_name") == "ExitPlanMode":
        return _base(request, "plan", "has a plan ready", "word")
    gist, _, plain = call_gist(request)
    told, _, _ = call_gist(request, fenced=True)
    asks: Asks = "none" if not whole(request) else "yes" if plain else "word"
    return _base(request, "call", _wants(gist, request), asks, told=_wants(told, request))


def _change(request: Mapping[str, Any]) -> str:
    """Seti's own words for the change, which say whether it wants a new secret or an existing one."""
    return spoken(str(request.get("summary") or "a change to its access").replace(":443", ""), 160)


def _prompt(text: object) -> str:
    words = spoken(text, 400).split()
    line = " ".join(words[:PROMPT_WORDS])
    return f"{line}{'...' if len(words) > PROMPT_WORDS else ''}".rstrip(".,") + "?"


def _base(row: Mapping[str, Any], kind: Kind, gist: str, asks: Asks, *, told: str = "") -> Pending:
    return Pending(
        id=str(row.get("id", "")),
        kind=kind,
        task_id=str(row.get("task_id", "")),
        title=spoken(row.get("task_title") or "An agent", TITLE_CHARS) or "An agent",
        gist=gist,
        asks=asks,
        digest=str(row.get("digest") or ""),
        created_at=str(row.get("created_at") or ""),
        timeout_at=str(row.get("timeout_at") or ""),
        told=told or gist,
    )


def parse_pending(data: object) -> list[Pending]:
    """Every request that holds an agent, from GET /requests; knowledge notes hold none."""
    fields: Mapping[str, Any] = data if isinstance(data, dict) else {}
    rows: list[Pending] = []
    for request in dicts(fields.get("permissions")):
        rows.append(_call(request))
    for question in dicts(fields.get("questions")):
        if question.get("kind") == "secret":
            rows.append(_base(question, "secret", "needs a secret, which you enter in Seti", "none"))
        else:
            rows.append(_base(question, "question", f"asks: {_prompt(question.get('prompt'))}", "none"))
    for change in dicts(fields.get("access")):
        thing = _change(change)
        rows.append(_base(change, "access", f"asks for {thing}; that one is yours, in Seti", "none"))
    return [row for row in rows if row.id]


QUESTIONS: dict[Asks, dict[Kind, str]] = {
    "yes": {"call": "Shall I allow it?"},
    "word": {"call": "Shall I read it, or allow it?", "plan": "Shall I summarise it, or approve it?"},
}


def sentence(pending: Pending, *, told: bool = False) -> str:
    """The request in one spoken sentence, with the question it takes.

    With `told`, the sentence as the model reads it: an email's words that are not Seti's stay out.
    """
    line = f"{pending.title} {(pending.told or pending.gist) if told else pending.gist}"
    question = QUESTIONS.get(pending.asks, {}).get(pending.kind)
    if question is None:
        return line if line.endswith("?") else f"{line}."
    return f"{line}. {question}"
