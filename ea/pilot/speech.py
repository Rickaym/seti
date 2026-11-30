"""Local speech to text and text to speech for the call pilot, on models cached outside the repo."""

import hashlib
import os
import shutil
import tarfile
import tempfile
import threading
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import sherpa_onnx

RELEASES = "https://github.com/k2-fsa/sherpa-onnx/releases/download"
DOWNLOAD_TIMEOUT_SECS = 300
THREADS = 2


@dataclass(frozen=True)
class Archive:
    name: str
    url: str
    sha256: str


WHISPER = Archive(
    "sherpa-onnx-whisper-tiny.en",
    f"{RELEASES}/asr-models/sherpa-onnx-whisper-tiny.en.tar.bz2",
    "2bd6cf965c8bb3e068ef9fa2191387ee63a9dfa2a4e37582a8109641c20005dd",
)
PIPER = Archive(
    "vits-piper-en_US-amy-low",
    f"{RELEASES}/tts-models/vits-piper-en_US-amy-low.tar.bz2",
    "c70f5284a09a7fd4ed203b39b2ff51cac1432b422b852eb647b481dade3cf639",
)


def cache_root() -> Path:
    """SETI_PILOT_CACHE, else ~/.cache/seti-pilot: never inside the checkout."""
    configured = os.environ.get("SETI_PILOT_CACHE", "").strip()
    return Path(configured).expanduser() if configured else Path.home() / ".cache" / "seti-pilot"


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch(archive: Archive) -> Path:
    """Downloads, checks and unpacks the archive once; returns its folder."""
    root = cache_root()
    target = root / archive.name
    if (target / ".complete").is_file():
        return target
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as scratch:
        packed = Path(scratch) / "model.tar.bz2"
        with (
            urllib.request.urlopen(archive.url, timeout=DOWNLOAD_TIMEOUT_SECS) as response,
            packed.open("wb") as out,
        ):
            shutil.copyfileobj(response, out)
        if _sha256(packed) != archive.sha256:
            raise OSError(f"{archive.url} failed its checksum")
        with tarfile.open(packed, "r:bz2") as tar:
            tar.extractall(scratch, filter="data")
        staged = Path(scratch) / archive.name
        (staged / ".complete").write_text("ok\n")
        if target.exists():
            shutil.rmtree(target)
        staged.rename(target)
    return target


class Transcriber:
    """Whisper tiny.en on the CPU; one decode at a time."""

    def __init__(self) -> None:
        stem = fetch(WHISPER) / "tiny.en-"
        self._engine: Any = sherpa_onnx.OfflineRecognizer.from_whisper(
            encoder=f"{stem}encoder.int8.onnx",
            decoder=f"{stem}decoder.int8.onnx",
            tokens=f"{stem}tokens.txt",
            num_threads=THREADS,
        )
        self._lock = threading.Lock()

    def text(self, samples: np.ndarray, rate: int) -> str:
        with self._lock:
            stream = self._engine.create_stream()
            stream.accept_waveform(rate, samples.astype(np.float32))
            self._engine.decode_stream(stream)
            return str(stream.result.text).strip()


class Voice:
    """Piper's Amy voice at 16 kHz; one synthesis at a time."""

    def __init__(self) -> None:
        folder = fetch(PIPER)
        vits = sherpa_onnx.OfflineTtsVitsModelConfig(
            model=str(folder / "en_US-amy-low.onnx"),
            tokens=str(folder / "tokens.txt"),
            data_dir=str(folder / "espeak-ng-data"),
        )
        config = sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(vits=vits, num_threads=THREADS)
        )
        self._engine: Any = sherpa_onnx.OfflineTts(config)
        self._lock = threading.Lock()

    def speak(self, text: str) -> tuple[np.ndarray, int]:
        """Float samples in -1..1 and their rate."""
        with self._lock:
            audio = self._engine.generate(text, sid=0, speed=1.0)
            return np.asarray(audio.samples, dtype=np.float32), int(audio.sample_rate)


def resample(samples: np.ndarray, rate: int, target: int) -> np.ndarray:
    """Linear resampling, enough for speech the rig only measures and transcribes."""
    if rate == target or samples.size == 0:
        return samples
    count = round(samples.size * target / rate)
    positions = np.linspace(0, samples.size - 1, count)
    return np.interp(positions, np.arange(samples.size), samples).astype(np.float32)


def to_pcm16(samples: np.ndarray) -> bytes:
    return (np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes()


def from_pcm16(data: bytes) -> np.ndarray:
    return np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768


def dbfs(samples: np.ndarray) -> float:
    """RMS level in dBFS; -120 for digital silence."""
    if samples.size == 0:
        return -120.0
    rms = float(np.sqrt(np.mean(np.square(samples, dtype=np.float64))))
    return round(20 * np.log10(rms), 1) if rms > 1e-6 else -120.0
