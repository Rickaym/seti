import pytest

from seti_ea.wake_phrase import WakePhrase, sound_key

HEY_SETI = WakePhrase("Hey Seti")

WAKES = [
    "Hey Seti, what is running?",
    "hey seti",
    "Hey, Seti!",
    "HEY SETI what failed",
    "Hey Set\u00ed, what failed?",
    "Hey Set\u0131, ne var?",
    "Hey Setty, what is running?",
    "Hey Settie.",
    "Hey Sety.",
    "Hey Seddy, what failed?",
    "Hey Sethi.",
    "Hey Setti.",
    "Hey Settee.",
    "Hey city, what is running?",
    "Hey Siti.",
    "Hey Sitty.",
    "Hey Saidy, show me the agents.",
    "Hey Sadie, read my last message.",
    "Hey Suddy, start a new task.",
    "Hey Sari, what failed?",
    "Hey Sett, start a new task.",
    "Hey set e, what failed?",
    "Hey set-ee.",
    "Hey said he, what is on my calendar?",
    "Hey S.E.T.I., what failed?",
    "Hay Seti.",
    "Hi Seti, what failed?",
    "Okay Seti, what failed?",
    "OK Seti.",
    "O.K. Seti.",
    "Ey Seti, ne var?",
    "Um, hey Seti, what failed?",
    "So yes. Hey Seti, what failed?",
    "We can go to dinner. Hey Seti, what is on my calendar?",
]

STAYS_ASLEEP = [
    "Seti, what is running?",
    "City hall is closed today.",
    "He said he would call back later.",
    "Okay, set it up for tomorrow morning.",
    "Hi, said the woman at the counter.",
    "Okay, said Tom, let us go.",
    "Hey, set the table please.",
    "Hey, set a reminder for five.",
    "Okay, settle down everyone.",
    "Hey, steady on, it is slippery.",
    "Hey, study group is at six.",
    "Hi, I live in the city now.",
    "Okay so the settings page is broken.",
    "Hey, sit down for a minute.",
    "Hey, that seat is taken.",
    "Hey there, the site is down.",
    "Hey Siri, what is the weather?",
    "Hey, Seattle is rainy today.",
    "Okay, sexy new phone you got.",
    "Hey Setting up",
    "Hey, cities are loud.",
    "Hey, sad news from the office.",
    "Hey, the city is loud.",
    "I told them we would meet the team and then hey Seti, what failed?",
    "Did you just say hey Seti",
]


@pytest.mark.parametrize("text", WAKES)
def test_the_phrase_wakes_however_speech_to_text_spells_it(text: str) -> None:
    assert HEY_SETI.find(text) is not None


@pytest.mark.parametrize("text", STAYS_ASLEEP)
def test_ordinary_speech_and_a_lone_name_do_not_wake(text: str) -> None:
    assert HEY_SETI.find(text) is None


def test_the_match_covers_only_the_phrase() -> None:
    text = "So yes. Hey, Setty! Set it up for tomorrow."
    heard = HEY_SETI.find(text)
    assert heard is not None
    assert text[heard.start : heard.end] == "Hey, Setty"
    assert text[heard.end :] == "! Set it up for tomorrow."


def test_a_phrase_without_a_greeting_matches_only_as_written() -> None:
    computer = WakePhrase("Computer")
    assert computer.find("Computer, what failed?") is not None
    assert computer.find("Komputer, what failed?") is None
    assert WakePhrase("Seti").find("City, what failed?") is None
    assert WakePhrase("  ").find("anything") is None


def test_another_name_after_a_greeting_takes_its_own_sound_alikes() -> None:
    jarvis = WakePhrase("OK Jarvis")
    assert jarvis.find("Hey Jarvus, what failed?") is not None
    assert jarvis.find("Okay Jervis.") is not None
    assert jarvis.find("Hey Seti.") is None
    assert WakePhrase("Hey Al").find("Hey all, lunch is here.") is None


@pytest.mark.parametrize(
    ("word", "key"),
    [
        ("Seti", "sata"),
        ("city", "sata"),
        ("Seddy", "sata"),
        ("Sethi", "sata"),
        ("Settee", "sata"),
        ("set", "sat"),
        ("site", "sat"),
        ("study", "stata"),
        ("cities", "satas"),
    ],
)
def test_the_sound_key(word: str, key: str) -> None:
    assert sound_key(word) == key
