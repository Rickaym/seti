from collections.abc import Mapping

import pytest

from seti_ea.bot import voice_text_transforms
from seti_ea.speech import GithubKind, SlackNames, slack_ids, speakable

NAMES = {"C0RELEASE01": "release-notes", "U0ANA000001": "Ana"}

CASES = [
    # Channels: the context says whether it is Slack's.
    ("I posted it to #release-notes.", "en", False, "I posted it to the release-notes channel."),
    ("Sent to #release-notes.", "en", True, "Sent to the release-notes Slack channel."),
    ("Post in the #release-notes channel", "en", True, "Post in the release-notes Slack channel"),
    ("Post in the #release-notes channel", "en", False, "Post in the release-notes channel"),
    ("The #release-notes Slack channel is quiet", "en", False, "The release-notes Slack channel is quiet"),
    ("#ops.alerts is noisy", "en", False, "the ops.alerts channel is noisy"),
    # Mentions: the name alone; a broadcast says who it reaches.
    ("Ask @ana about it.", "en", False, "Ask ana about it."),
    ("It pings @here and @Channel", "en", True, "It pings everyone here and everyone in the channel"),
    # Slack markup: labels and learned names, never ids.
    ("See <#C0RELEASE01|release-notes> now", "en", False, "See the release-notes Slack channel now"),
    ("See <#C0RELEASE01> with <@U0ANA000001>", "en", False, "See the release-notes Slack channel with Ana"),
    ("See <#C0UNKNOWN01> with <@U0UNKNOWN1>", "en", False, "See a Slack channel with someone on Slack"),
    ("Heads up <!here>", "en", True, "Heads up everyone here"),
    # Issue and PR numbers.
    ("Merged #288 today", "en", False, "Merged pull request 288 today"),
    ("PR #288 and Issue #12 are open", "en", False, "PR 288 and Issue 12 are open"),
    ("Merge acme/web#582 by squash", "en", False, "Merge pull request 582 in web by squash"),
    ("It reported `#2248` ready", "en", False, "It reported number 2248 ready"),
    # Left as written: headings, code, URLs, addresses, languages' # and HTML entities.
    ("## Release plan", "en", False, "## Release plan"),
    ("Run `#include <x>` first", "en", False, "Run `#include <x>` first"),
    ("```\n#release-notes\n```", "en", True, "```\n#release-notes\n```"),
    ("Open https://example.com/docs#setup", "en", False, "Open https://example.com/docs#setup"),
    ("Write to ana@example.com", "en", False, "Write to ana@example.com"),
    ("C# and F# with &#39; and @types/node", "en", False, "C# and F# with &#39; and @types/node"),
    # Quoted text: a real hashtag outside Slack, a channel in a Slack message.
    ('The post says "ship it #launchday"', "en", False, 'The post says "ship it hashtag launchday"'),
    ('It says "see #release-notes"', "en", True, 'It says "see the release-notes Slack channel"'),
    # Turkish, as any language but English: the marks go, no English word comes in.
    ("#release-notes kanal\u0131na yazd\u0131m", "tr", True, "release-notes kanal\u0131na yazd\u0131m"),
    ("#release-notes'a yazd\u0131m", "tr", False, "release-notes'a yazd\u0131m"),
    ("#288 numaral\u0131 PR, @ana", "tr", False, "288 numaral\u0131 PR, ana"),
    ("<#C0RELEASE01> kanal\u0131", "tr", False, "release-notes kanal\u0131"),
]


@pytest.mark.parametrize(("text", "language", "slack", "said"), CASES)
def test_references_are_said_in_words(text: str, language: str, slack: bool, said: str) -> None:
    assert speakable(text, language=language, slack=slack, names=NAMES) == said


GITHUB_CASES: list[tuple[str, str, GithubKind | None, str]] = [
    # A verb only a pull request takes says what the number is.
    ("Merge acme/web#582 by squash", "en", None, "Merge pull request 582 in web by squash"),
    ("Review web#9 today", "en", None, "Review pull request 9 in web today"),
    # Else the call says, or it stays a number.
    ("Comment on acme/web#5", "en", "pull request", "Comment on pull request 5 in web"),
    ("Comment on acme/web#5", "en", "issue", "Comment on issue 5 in web"),
    ("Comment on acme/web#5", "en", None, "Comment on number 5 in web"),
    ("Close #41", "en", "issue", "Close issue 41"),
    ("See PR seti#12", "en", None, "See pull request 12 in seti"),
    ("Edit ticket #7", "en", "pull request", "Edit ticket 7"),
    # Turkish: the repo, the number and what it is, never an English word.
    ("Merge acme/web#582", "tr", None, "Merge web 582 numaral\u0131 PR"),
    ("acme/web#5 kapand\u0131", "tr", "issue", "web 5 numaral\u0131 issue kapand\u0131"),
    ("acme/web#5 kapand\u0131", "tr", None, "web 5 kapand\u0131"),
    ("#288 numaral\u0131 PR", "tr", "pull request", "288 numaral\u0131 PR"),
    # Any other language: the mark goes.
    ("Merge acme/web#582", "de", "pull request", "Merge web 582"),
]


@pytest.mark.parametrize(("text", "language", "github", "said"), GITHUB_CASES)
def test_numbered_references_say_what_they_are_and_where(
    text: str, language: str, github: GithubKind | None, said: str
) -> None:
    assert speakable(text, language=language, github=github) == said


def test_slack_ids_lists_unlabelled_ids_once() -> None:
    text = "<#C0RELEASE01> <#C0RELEASE01|x> <@U0ANA000001> <#C0RELEASE01>"
    assert slack_ids(text) == ["C0RELEASE01", "U0ANA000001"]


async def test_slack_names_asks_each_id_once_and_survives_a_failed_lookup() -> None:
    asked: list[list[str]] = []

    async def lookup(ids: list[str]) -> Mapping[str, str]:
        asked.append(ids)
        if "U0BROKEN001" in ids:
            raise RuntimeError("down")
        return {i: NAMES[i] for i in ids if i in NAMES}

    names = SlackNames(lookup)
    assert await names.of(["C0RELEASE01"]) == {"C0RELEASE01": "release-notes"}
    assert await names.of(["C0RELEASE01", "U0ANA000001"]) == NAMES
    assert await names.of(["U0BROKEN001"]) == NAMES
    assert asked == [["C0RELEASE01"], ["U0ANA000001"], ["U0BROKEN001"]]


async def test_call_speech_says_channels_in_the_calls_language_with_learned_names() -> None:
    language = ["en"]

    async def lookup(ids: list[str]) -> Mapping[str, str]:
        return {i: NAMES[i] for i in ids if i in NAMES}

    transforms = voice_text_transforms(lambda: language[0], SlackNames(lookup))

    async def said(text: str) -> str:
        for _, transform in transforms:
            text = await transform(text, "sentence")
        return text

    assert await said("I posted it to **#release-notes** for <@U0ANA000001>.") == (
        "I posted it to the release-notes channel for Ana."
    )
    language[0] = "tr"
    assert (
        await said("**#release-notes** kanal\u0131na yazd\u0131m.")
        == "release-notes kanal\u0131na yazd\u0131m."
    )
