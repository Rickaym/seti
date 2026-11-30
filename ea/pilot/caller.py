"""Writes the caller's side of a pilot scenario as a WAV for Chromium's fake microphone.

Usage: uv run --project ea python ea/pilot/caller.py <out.wav> '<json script>'
The script is {"secs": total, "lines": [[offset_secs, "text"], ...]}, with optional "rate" (48000)
and "noise_dbfs" (-60): the room's noise floor in the quiet parts, or null for digital zeros, as a
microphone gives through noise suppression in a quiet room or as speech alone for mixing.
"""

import json
import sys
import wave
from typing import Any

import numpy as np
from speech import Voice, resample, to_pcm16

RATE = 48000
NOISE_DBFS = -60.0
SPEECH_PEAK = 0.5


def render(script: dict[str, Any], voice: Voice, rate: int) -> np.ndarray:
    size = int(float(script["secs"]) * rate)
    noise = script.get("noise_dbfs", NOISE_DBFS)
    level = 0.0 if noise is None else 10 ** (float(noise) / 20)
    track = np.random.default_rng(7).normal(0.0, level, size).astype(np.float32)
    for offset, text in script["lines"]:
        samples, source = voice.speak(str(text))
        speech = resample(samples, source, rate)
        speech *= SPEECH_PEAK / max(float(np.max(np.abs(speech))), 1e-6)
        start = int(float(offset) * rate)
        end = min(start + speech.size, track.size)
        track[start:end] += speech[: end - start]
    return track


def main() -> None:
    out, script = sys.argv[1], json.loads(sys.argv[2])
    rate = int(script.get("rate", RATE))
    track = render(script, Voice(), rate)
    with wave.open(out, "wb") as f:
        f.setnchannels(1)
        f.setsampwidth(2)
        f.setframerate(rate)
        f.writeframes(to_pcm16(track))


if __name__ == "__main__":
    main()
