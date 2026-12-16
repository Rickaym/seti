"""References as they sound: channels, mentions, Slack ids and issue numbers in words, never marks.

English gets words around a name ("the deploys channel", "number 288"); any other language only
loses the mark, so no English word lands in its sentence. Code, URLs, addresses and headings stay
as they are. Outside a Slack context a #word in double quotes is a real hashtag.
"""

import asyncio
import re
from collections.abc import Awaitable, Callable, Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Literal, cast

from loguru import logger

from seti_ea.seti import SetiClient

ENGLISH = "en"
GithubKind = Literal["pull request", "issue"]
# A name lookup that takes longer than this leaves the id unnamed rather than hold up speech.
LOOKUP_SECS = 1.5
SLACK_ID = r"[A-Z][A-Z0-9]{8,11}"
# Inline code that is only a reference is the reference, as in `#288`; any other code stays.
CODE = re.compile(r"```.*?```|`([^`\n]*)`", re.DOTALL)
KEPT = re.compile(r"[A-Za-z][\w+.-]*://\S+|www\.\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
QUOTED = re.compile('"[^"\n]*"|\u201c[^\u201d\n]*\u201d')
SLACK_CHANNEL = re.compile(rf"<#({SLACK_ID})(?:\|([^>]*))?>")
SLACK_PERSON = re.compile(rf"<@({SLACK_ID})(?:\|([^>]*))?>")
SLACK_BROADCAST = re.compile(r"<!(here|channel|everyone)(?:\|[^>]*)?>", re.IGNORECASE)
SLACK_GROUP = re.compile(r"<!subteam\^[A-Z0-9]+(?:\|@?([^>]*))?>")
NAME = r"[^\W\d_][\w-]*(?:\.[\w-]+)*"
CHANNEL = re.compile(
    rf"(?P<the>\b[Tt]he\s+)?(?<![\w/&#@])#(?P<name>{NAME})(?![\w/-])(?P<after>\s+(?:Slack\s+)?channel\b)?"
)
ISSUE = re.compile(
    r"(?P<kind>\b(?i:PR|pull request|issue|ticket)\s+)?(?:(?:[\w.-]+/)?(?P<repo>[\w.-]+))?"
    r"(?<![&#])#(?P<number>\d+)\b"
)
MENTION = re.compile(rf"(?<![\w.+@-])@(?P<name>{NAME})(?![\w/-])")
BROADCASTS = {"here": "everyone here", "channel": "everyone in the channel", "everyone": "everyone"}
# A verb that only a pull request takes, so the number after it is one: "Merge acme/web#582".
PR_VERB = re.compile(r"\b(?:merg|review|approv|squash)\w*\W+(?:[\w.-]+/)?[\w.-]*\W*$", re.IGNORECASE)
TURKISH = "tr"
TURKISH_KINDS = {"pull request": "PR", "issue": "issue"}
WHOLE_REFERENCE = re.compile(rf"(?:[\w.-]+/)?[\w.-]*#\d+|#{NAME}|@{NAME}")


def _channel(name: str, *, english: bool, slack: bool, the: str = "the ") -> str:
    if not english:
        return name
    return f"{the}{name} {'Slack ' if slack else ''}channel"


def _slack_ids(text: str, names: Mapping[str, str], english: bool) -> str:
    def channel(found: re.Match[str]) -> str:
        name = (found[2] or "").strip() or names.get(found[1], "")
        if name:
            return _channel(name.removeprefix("#"), english=english, slack=True)
        return "a Slack channel" if english else "Slack"

    def person(found: re.Match[str]) -> str:
        name = (found[2] or "").strip() or names.get(found[1], "")
        return name or ("someone on Slack" if english else "Slack")

    def broadcast(found: re.Match[str]) -> str:
        word = found[1].lower()
        return BROADCASTS[word] if english else word

    text = SLACK_CHANNEL.sub(channel, text)
    text = SLACK_PERSON.sub(person, text)

    def group(found: re.Match[str]) -> str:
        return (found[1] or "").strip() or ("a Slack group" if english else "Slack")

    text = SLACK_BROADCAST.sub(broadcast, text)
    return SLACK_GROUP.sub(group, text)


@dataclass(frozen=True)
class _Say:
    """How one text is spoken: its language, and what its context says references are."""

    language: str
    slack: bool
    github: GithubKind | None

    @property
    def english(self) -> bool:
        return self.language.split("-")[0].casefold() == ENGLISH


def _kind_of(found: re.Match[str], text: str, say: _Say) -> str | None:
    """Whether a numbered reference is a pull request or an issue, if its words or context say."""
    written = (found["kind"] or "").strip().lower()
    if written:
        return "issue" if written in ("issue", "ticket") else "pull request"
    if PR_VERB.search(text[: found.start()]):
        return "pull request"
    return say.github


def _turkish_issue(number: str, repo: str, kind: str | None, rest: str) -> str:
    lead = f"{repo} {number}" if repo else number
    if kind is None or rest.lstrip().lower().startswith("numaral"):
        return lead
    return f"{lead} numaral\u0131 {TURKISH_KINDS[kind]}"


def _issues(text: str, say: _Say) -> str:
    def said(found: re.Match[str]) -> str:
        number, repo = found["number"], found["repo"] or ""
        kind = _kind_of(found, text, say)
        written = (found["kind"] or "").strip()
        if say.language.split("-")[0] == TURKISH:
            return _turkish_issue(number, repo, kind, text[found.end() :])
        if not say.english:
            return f"{repo} {number}" if repo else number
        word = written if written and repo == "" else (kind or "number")
        return f"{word} {number} in {repo}" if repo else f"{word} {number}"

    return ISSUE.sub(said, text)


def _channels(text: str, say: _Say, quoted: bool) -> str:
    english, slack = say.english, say.slack

    def said(found: re.Match[str]) -> str:
        name = found["name"]
        if quoted and not slack:
            return f"{found['the'] or ''}{'hashtag ' if english else '#'}{name}{found['after'] or ''}"
        if not english:
            return f"{found['the'] or ''}{name}{found['after'] or ''}"
        after = found["after"]
        if after is not None and (" Slack " in f" {after.strip()} " or not slack):
            return f"{found['the'] or 'the '}{name}{after}"
        return _channel(name, english=True, slack=slack, the=found["the"] or "the ")

    return CHANNEL.sub(said, text)


def _mentions(text: str, english: bool) -> str:
    def said(found: re.Match[str]) -> str:
        name = found["name"]
        return BROADCASTS.get(name.lower(), name) if english else name

    return MENTION.sub(said, text)


def _plain(text: str, say: _Say, quoted: bool = False) -> str:
    text = _issues(text, say)
    text = _channels(text, say, quoted)
    return _mentions(text, say.english)


def _prose(text: str, say: _Say) -> str:
    """Text with no code or URL in it: quoted stretches apart, since a #word in them may be a tag."""
    out: list[str] = []
    at = 0
    for found in QUOTED.finditer(text):
        out.append(_plain(text[at : found.start()], say))
        out.append(_plain(found[0], say, quoted=True))
        at = found.end()
    out.append(_plain(text[at:], say))
    return "".join(out)


def _outside_kept(text: str, say: _Say) -> str:
    out: list[str] = []
    at = 0
    for found in KEPT.finditer(text):
        out.append(_prose(text[at : found.start()], say))
        out.append(found[0])
        at = found.end()
    out.append(_prose(text[at:], say))
    return "".join(out)


def speakable(
    text: str,
    *,
    language: str = ENGLISH,
    slack: bool = False,
    github: GithubKind | None = None,
    names: Mapping[str, str] | None = None,
) -> str:
    """The text as it should sound; with `slack`, a #name is a Slack channel even inside quotes.

    `github` says what a numbered reference such as acme/web#582 is when its own words do not.
    """
    say = _Say(language, slack, github)
    text = _slack_ids(text, names or {}, say.english)
    out: list[str] = []
    at = 0
    for found in CODE.finditer(text):
        out.append(_outside_kept(text[at : found.start()], say))
        inner = (found[1] or "").strip()
        whole = WHOLE_REFERENCE.fullmatch(inner) is not None
        out.append(_plain(inner, say) if whole else found[0])
        at = found.end()
    out.append(_outside_kept(text[at:], say))
    return "".join(out)


def slack_ids(text: str) -> list[str]:
    """The channel and person ids a text's Slack markup names without a label."""
    found = [m[1] for pattern in (SLACK_CHANNEL, SLACK_PERSON) for m in pattern.finditer(text) if not m[2]]
    return list(dict.fromkeys(found))


Lookup = Callable[[list[str]], Awaitable[Mapping[str, str]]]


class SlackNames:
    """The names Seti learned for Slack ids, asked once per id for one call."""

    def __init__(self, lookup: Lookup) -> None:
        self._lookup = lookup
        self._known: dict[str, str] = {}
        self._asked: set[str] = set()

    async def of(self, ids: Iterable[str]) -> Mapping[str, str]:
        wanted = [i for i in ids if i not in self._asked]
        if wanted:
            self._asked.update(wanted)
            try:
                found = await asyncio.wait_for(self._lookup(wanted), LOOKUP_SECS)
            except Exception as e:
                logger.debug(f"EA Slack names not read: {e}")
                found = {}
            self._known.update({key: name for key, name in found.items() if name})
        return self._known


def slack_names(seti: SetiClient) -> SlackNames:
    """Names from Seti's directory of the Slack channels and people it has seen."""

    async def lookup(ids: list[str]) -> Mapping[str, str]:
        found = await seti.get("/channels/slack-names", {"ids": ",".join(ids)})
        rows = cast(Mapping[str, Any], found) if isinstance(found, dict) else {}
        return {key: value for key, value in rows.items() if isinstance(value, str)}

    return SlackNames(lookup)
