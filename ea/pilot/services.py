"""Local stand-ins for Deepgram, ElevenLabs and the model API, with the pilot's event log.

Speech to text and text to speech are real (Whisper and Piper on this host); only the model's
replies are scripted, and they repeat what the EA heard so a run can check it from the reply.
"""

import asyncio
import base64
import json
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Any

from fastapi import FastAPI, Request, WebSocket
from fastapi.responses import JSONResponse, StreamingResponse
from speech import Transcriber, Voice, dbfs, from_pcm16, resample, to_pcm16
from starlette.websockets import WebSocketDisconnect

MAX_HEARD_SECS = 20
CHUNK_SECS = 0.1
GREETING = "Hello, I am listening."


class EventLog:
    """Everything the EA's side saw, in order, with wall-clock milliseconds."""

    def __init__(self, path: str) -> None:
        self.events: list[dict[str, Any]] = []
        self._path = path

    def add(self, kind: str, **fields: Any) -> None:
        event = {"t": int(time.time() * 1000), "kind": kind, **fields}
        self.events.append(event)
        with open(self._path, "a", encoding="utf-8") as out:
            out.write(json.dumps(event) + "\n")


def reply_to(heard: str) -> str:
    return f"You said: {heard}" if heard else GREETING


def results(transcript: str, secs: float) -> dict[str, Any]:
    """A final Deepgram result as the finalize message gets it."""
    return {
        "type": "Results",
        "channel_index": [0, 1],
        "duration": secs,
        "start": 0.0,
        "is_final": True,
        "speech_final": True,
        "from_finalize": True,
        "channel": {"alternatives": [{"transcript": transcript, "confidence": 0.99, "words": []}]},
        "metadata": {
            "request_id": str(uuid.uuid4()),
            "model_info": {"name": "pilot-whisper", "version": "tiny.en", "arch": "whisper"},
            "model_uuid": str(uuid.uuid4()),
        },
    }


def alignment(text: str, secs: float) -> dict[str, list[Any]]:
    chars = list(text)
    step = int(secs * 1000 / max(len(chars), 1))
    return {
        "chars": chars,
        "charStartTimesMs": [i * step for i in range(len(chars))],
        "charDurationsMs": [step] * len(chars),
    }


def last_user_text(messages: list[dict[str, Any]]) -> str:
    for message in reversed(messages):
        if message.get("role") != "user":
            continue
        content = message.get("content")
        if isinstance(content, str):
            return content.strip()
        if isinstance(content, list):
            parts = [str(p.get("text", "")) for p in content if isinstance(p, dict)]
            return " ".join(parts).strip()
    return ""


def chunk(model: str, delta: dict[str, Any], finish: str | None = None) -> str:
    body = {
        "id": "pilot",
        "object": "chat.completion.chunk",
        "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    return f"data: {json.dumps(body)}\n\n"


async def stream_reply(model: str, text: str) -> AsyncIterator[str]:
    yield chunk(model, {"role": "assistant", "content": ""})
    for word in text.split(" "):
        yield chunk(model, {"content": word + " "})
    yield chunk(model, {}, "stop")
    usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
    body = {"id": "pilot", "object": "chat.completion.chunk", "model": model, "choices": [], "usage": usage}
    yield f"data: {json.dumps(body)}\n\n"
    yield "data: [DONE]\n\n"


def completion(model: str, text: str) -> dict[str, Any]:
    message = {"role": "assistant", "content": text}
    return {
        "id": "pilot",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model,
        "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    }


def response(text: str) -> dict[str, Any]:
    content = [{"type": "output_text", "text": text, "annotations": []}]
    return {
        "id": "pilot",
        "object": "response",
        "created_at": int(time.time()),
        "status": "completed",
        "model": "pilot",
        "output": [
            {"type": "message", "id": "m", "role": "assistant", "status": "completed", "content": content}
        ],
        "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
    }


class Listener:
    """One Deepgram stream: counts what arrives each second and transcribes on Finalize."""

    def __init__(self, log: EventLog, ears: Transcriber, rate: int) -> None:
        self._log = log
        self._ears = ears
        self._rate = rate
        self._heard = bytearray()
        self._second = bytearray()

    def audio(self, data: bytes) -> None:
        self._heard += data
        cap = MAX_HEARD_SECS * self._rate * 2
        if len(self._heard) > cap:
            del self._heard[: len(self._heard) - cap]
        self._second += data
        if len(self._second) >= self._rate * 2:
            samples = from_pcm16(bytes(self._second))
            self._log.add("ea-audio", secs=round(samples.size / self._rate, 2), dbfs=dbfs(samples))
            self._second.clear()

    async def finalize(self) -> dict[str, Any]:
        samples = from_pcm16(bytes(self._heard))
        self._heard.clear()
        text = await asyncio.to_thread(self._ears.text, samples, self._rate) if samples.size else ""
        self._log.add("ea-heard", text=text, secs=round(samples.size / self._rate, 2))
        return results(text, samples.size / self._rate)


def create_fakes(
    log: EventLog,
    end_call: Callable[[], Awaitable[None]],
    blackout: Callable[[float], None],
    hold: Callable[[list[dict[str, Any]]], None],
) -> FastAPI:
    app = FastAPI()
    ears = Transcriber()
    voice = Voice()

    @app.websocket("/v1/listen")
    async def listen(ws: WebSocket) -> None:
        await ws.accept()
        listener = Listener(log, ears, int(ws.query_params.get("sample_rate", "16000")))
        log.add("stt-open")
        try:
            while True:
                message = await ws.receive()
                if message["type"] == "websocket.disconnect":
                    break
                if message.get("bytes"):
                    listener.audio(message["bytes"])
                    continue
                kind = json.loads(message.get("text") or "{}").get("type")
                if kind == "Finalize":
                    await ws.send_json(await listener.finalize())
                elif kind == "CloseStream":
                    break
        except WebSocketDisconnect:
            pass
        log.add("stt-close")

    async def say(ws: WebSocket, context: str, text: str, rate: int) -> None:
        samples, source = await asyncio.to_thread(voice.speak, text)
        audio = resample(samples, source, rate)
        secs = audio.size / rate
        log.add("ea-says", text=text, secs=round(secs, 2), dbfs=dbfs(audio))
        step = int(rate * CHUNK_SECS)
        for start in range(0, audio.size, step):
            piece: dict[str, Any] = {
                "audio": base64.b64encode(to_pcm16(audio[start : start + step])).decode(),
                "contextId": context,
            }
            if start == 0:
                piece["alignment"] = alignment(text, secs)
            await ws.send_json(piece)

    @app.websocket("/v1/text-to-speech/{voice_id}/multi-stream-input")
    async def speak(ws: WebSocket, voice_id: str) -> None:
        del voice_id
        await ws.accept()
        rate = int(ws.query_params.get("output_format", "pcm_24000").split("_")[-1])
        try:
            while True:
                message = json.loads(await ws.receive_text())
                context = str(message.get("context_id", ""))
                text = str(message.get("text", "")).strip()
                if text:
                    await say(ws, context, text, rate)
                if message.get("close_context"):
                    await ws.send_json({"isFinal": True, "contextId": context})
                if message.get("close_socket"):
                    break
        except WebSocketDisconnect:
            pass

    @app.post("/v1/chat/completions")
    async def chat(request: Request) -> Any:
        body = await request.json()
        heard = last_user_text(body.get("messages", []))
        text = reply_to(heard)
        model = str(body.get("model", "pilot"))
        log.add("model", heard=heard, reply=text)
        if body.get("stream"):
            return StreamingResponse(stream_reply(model, text), media_type="text/event-stream")
        return completion(model, text)

    @app.post("/v1/responses")
    async def responses(request: Request) -> JSONResponse:
        await request.body()
        return JSONResponse(response("OK"))

    @app.get("/pilot/events")
    async def events(since: int = 0) -> list[dict[str, Any]]:
        return log.events[since:]

    @app.post("/pilot/blackout")
    async def drop(secs: float) -> dict[str, float]:
        blackout(secs)
        log.add("blackout", secs=secs)
        return {"secs": secs}

    @app.post("/pilot/end")
    async def end() -> dict[str, bool]:
        log.add("ea-ends-call")
        await end_call()
        return {"ended": True}

    @app.post("/pilot/requests")
    async def requests(request: Request) -> dict[str, int]:
        held = [row for row in await request.json() if isinstance(row, dict)]
        hold(held)
        log.add("requests-held", ids=[row.get("id") for row in held])
        return {"held": len(held)}

    @app.post("/pilot/mark")
    async def mark(request: Request) -> dict[str, bool]:
        log.add("mark", **(await request.json()))
        return {"ok": True}

    return app
