"""Feeds the Android emulator's microphone and listens to its speaker, through its gRPC API.

Usage: uv run --project ea python ea/pilot/emu_audio.py <grpc host:port> <events.jsonl>
Reads lines on stdin: `say <wav>` mixes that file into the microphone, which otherwise carries
room noise in real time; `quit` stops. Each second it logs the level of what the emulator played.
"""

import importlib
import json
import os
import queue
import sys
import threading
import time
import wave
from importlib.metadata import version
from pathlib import Path
from typing import Any

import grpc
import numpy as np
from google.protobuf import empty_pb2
from grpc_tools import protoc
from speech import cache_root, dbfs, from_pcm16, to_pcm16

RATE = 16000
FRAME_SECS = 0.02
NOISE_DBFS = -60.0
PROTO = Path(os.environ.get("ANDROID_HOME", Path.home() / "android-sdk")) / "emulator" / "lib"


def stubs() -> tuple[Any, Any]:
    out = cache_root() / f"emulator-grpc-{version('grpcio-tools')}"
    out.mkdir(parents=True, exist_ok=True)
    if not (out / "emulator_controller_pb2_grpc.py").is_file():
        include = Path(protoc.__file__).parent / "_proto"
        args = ["protoc", f"-I{PROTO}", f"-I{include}", f"--python_out={out}", f"--grpc_python_out={out}"]
        if protoc.main([*args, str(PROTO / "emulator_controller.proto")]) != 0:
            raise RuntimeError("could not compile the emulator's gRPC API")
    sys.path.insert(0, str(out))
    return importlib.import_module("emulator_controller_pb2"), importlib.import_module(
        "emulator_controller_pb2_grpc"
    )


class Log:
    def __init__(self, path: str) -> None:
        self._path = path
        self._lock = threading.Lock()

    def add(self, kind: str, **fields: Any) -> None:
        line = json.dumps({"t": int(time.time() * 1000), "kind": kind, **fields})
        with self._lock, open(self._path, "a", encoding="utf-8") as out:
            out.write(line + "\n")


def read_wav(path: str) -> np.ndarray:
    with wave.open(path, "rb") as f:
        if f.getframerate() != RATE or f.getnchannels() != 1:
            raise ValueError(f"{path} must be 16 kHz mono")
        return from_pcm16(f.readframes(f.getnframes()))


class Microphone:
    """An endless room-noise signal in real time, with queued speech mixed in."""

    def __init__(self, pb: Any, log: Log) -> None:
        self._pb = pb
        self._log = log
        self._speech: queue.Queue[np.ndarray] = queue.Queue()
        self._current = np.zeros(0, dtype=np.float32)
        self._noise = np.random.default_rng(3)
        self.running = True

    def say(self, path: str) -> None:
        self._speech.put(read_wav(path))

    def _frame(self) -> np.ndarray:
        size = int(RATE * FRAME_SECS)
        frame = self._noise.normal(0.0, 10 ** (NOISE_DBFS / 20), size).astype(np.float32)
        if self._current.size == 0 and not self._speech.empty():
            self._current = self._speech.get()
            self._log.add("mic-speech-start", secs=round(self._current.size / RATE, 2))
        if self._current.size:
            take = self._current[:size]
            frame[: take.size] += take
            self._current = self._current[size:]
        return frame

    def packets(self) -> Any:
        fmt = self._pb.AudioFormat(
            samplingRate=RATE,
            channels=self._pb.AudioFormat.Mono,
            format=self._pb.AudioFormat.AUD_FMT_S16,
            mode=self._pb.AudioFormat.MODE_REAL_TIME,
        )
        due = time.monotonic()
        while self.running:
            frame = self._frame()
            due += FRAME_SECS
            time.sleep(max(0.0, due - time.monotonic()))
            yield self._pb.AudioPacket(format=fmt, timestamp=int(time.time() * 1e6), audio=to_pcm16(frame))


def inject(stub: Any, mic: Microphone, log: Log) -> None:
    while mic.running:
        try:
            stub.injectAudio(mic.packets())
        except grpc.RpcError as e:
            log.add("mic-error", error=str(e.code()))
            time.sleep(1)


def listen(stub: Any, pb: Any, log: Log) -> None:
    fmt = pb.AudioFormat(samplingRate=RATE, channels=pb.AudioFormat.Mono, format=pb.AudioFormat.AUD_FMT_S16)
    while True:
        try:
            pending = bytearray()
            for packet in stub.streamAudio(fmt):
                pending += packet.audio
                if len(pending) >= RATE * 2:
                    log.add("speaker", dbfs=dbfs(from_pcm16(bytes(pending))))
                    pending.clear()
        except grpc.RpcError as e:
            log.add("speaker-error", error=str(e.code()))
            time.sleep(1)


def main() -> None:
    target, events = sys.argv[1], sys.argv[2]
    pb, pb_grpc = stubs()
    log = Log(events)
    stub = pb_grpc.EmulatorControllerStub(grpc.insecure_channel(target))
    stub.setMicrophoneState(pb.MicrophoneState(realAudioEnabled=True))
    log.add("mic-state", real=bool(stub.getMicrophoneState(empty_pb2.Empty()).realAudioEnabled))
    mic = Microphone(pb, log)
    threading.Thread(target=inject, args=(stub, mic, log), daemon=True).start()
    threading.Thread(target=listen, args=(stub, pb, log), daemon=True).start()
    print("emulator audio ready", flush=True)
    for line in sys.stdin:
        command, _, arg = line.strip().partition(" ")
        if command == "say":
            mic.say(arg)
        elif command == "quit":
            break
    mic.running = False


if __name__ == "__main__":
    main()
