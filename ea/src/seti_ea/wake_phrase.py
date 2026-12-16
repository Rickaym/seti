"""Finds the wake phrase in a transcript, allowing for how speech to text spells the name in it.

A phrase that starts with a greeting, such as "Hey Seti", matches any greeting followed at once by
the name or a word that sounds like it. A phrase with no greeting matches only as written, so a
lone look-alike such as "city" never wakes the EA. The phrase must open the transcript or a
sentence in it; the words after it are left exactly as heard.
"""

import re
import unicodedata
from dataclasses import dataclass
from typing import Literal

GREETINGS = frozenset({"hey", "hay", "hei", "ey", "hi", "ok", "okay"})
GREETING_RUNS = (("o", "k"),)
# Renderings of Seti measured from speech to text that its sound key does not catch.
NAME_RENDERINGS: dict[str, tuple[tuple[str, ...], ...]] = {
    "seti": (("s", "e", "t", "i"), ("set", "e"), ("set", "ee"), ("said", "he"), ("sari",), ("sett",)),
}
# Words a sentence may start with before the phrase: "So, hey Seti" or "Um hey Seti".
START_WORDS = 3
MIN_SOUND_KEY_LETTERS = 4
WORD = re.compile(r"\w+")


def fold(word: str) -> str:
    """Lower case with accents removed, so an accented or dotless-i Seti and SETI all read seti."""
    decomposed = unicodedata.normalize("NFKD", word)
    return (
        "".join(c for c in decomposed if not unicodedata.combining(c))
        .casefold()
        .replace("\N{LATIN SMALL LETTER DOTLESS I}", "i")
    )


def sound_key(word: str) -> str:
    """How a word sounds, coarsely: Seti, city, Setty, Seddy, Sethi and Sadie all give sata.

    Soft c reads s, th reads t, d reads t, other h is silent, a silent final e goes, doubled
    letters count once and every run of vowels counts as one vowel.
    """
    w = re.sub(r"^c(?=[eiy])", "s", fold(word))
    w = re.sub(r"(?<=[^aeiouy])e$", "", w.replace("th", "t"))
    w = re.sub(r"(?<=.)h", "", w).replace("d", "t")
    w = re.sub(r"(.)\1+", r"\1", w)
    return re.sub(r"[aeiouy]+", "a", w)


@dataclass(frozen=True)
class Word:
    text: str
    start: int
    end: int
    opens_sentence: bool


def words_of(text: str) -> list[Word]:
    """The transcript's words, folded, with where each sits in the original text."""
    found: list[Word] = []
    before = 0
    for m in WORD.finditer(text):
        opens = not found or any(c in ".!?" for c in text[before : m.start()])
        found.append(Word(fold(m.group()), m.start(), m.end(), opens))
        before = m.end()
    return found


@dataclass(frozen=True)
class Slot:
    """One word of the phrase: a greeting, a name that takes sound-alikes, or a word as written."""

    word: str
    kind: Literal["greeting", "name", "exact"]

    def runs(self) -> list[tuple[str, ...]]:
        if self.kind == "greeting":
            return [*GREETING_RUNS, *((g,) for g in GREETINGS)]
        return [(self.word,), *NAME_RENDERINGS.get(self.word, ())] if self.kind == "name" else [(self.word,)]

    def length_at(self, heard: list[Word], i: int) -> int:
        """How many words from i this slot covers, or 0 when it does not match there."""
        for run in sorted(self.runs(), key=len, reverse=True):
            if tuple(w.text for w in heard[i : i + len(run)]) == run:
                return len(run)
        if self.kind == "name" and i < len(heard) and self._sounds_like(heard[i].text):
            return 1
        return 0

    def _sounds_like(self, word: str) -> bool:
        return len(self.word) >= MIN_SOUND_KEY_LETTERS and sound_key(word) == sound_key(self.word)


def slots_of(phrase: str) -> list[Slot]:
    words = [fold(w) for w in WORD.findall(phrase)]
    if not words or words[0] not in GREETINGS:
        return [Slot(w, "exact") for w in words]
    return [Slot(words[0], "greeting"), *(Slot(w, "name") for w in words[1:])]


@dataclass(frozen=True)
class Heard:
    """Where the phrase sits in the transcript, as character offsets."""

    start: int
    end: int


class WakePhrase:
    """The configured phrase, ready to find in transcripts."""

    def __init__(self, phrase: str) -> None:
        self.phrase = phrase
        self._slots = slots_of(phrase)

    def find(self, text: str) -> Heard | None:
        """The first match that opens the transcript or a sentence, give or take a few words."""
        if not self._slots:
            return None
        heard = words_of(text)
        for i in range(len(heard)):
            if not self._opens(heard, i):
                continue
            end = self._match_at(heard, i)
            if end is not None:
                return Heard(heard[i].start, heard[end - 1].end)
        return None

    @staticmethod
    def _opens(heard: list[Word], i: int) -> bool:
        return any(heard[j].opens_sentence for j in range(max(0, i - START_WORDS), i + 1))

    def _match_at(self, heard: list[Word], i: int) -> int | None:
        at = i
        for slot in self._slots:
            length = slot.length_at(heard, at)
            if length == 0:
                return None
            at += length
        return at
