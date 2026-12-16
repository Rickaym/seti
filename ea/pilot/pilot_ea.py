"""Runs the real EA for the call pilot, with local speech services and a switch to drop its UDP.

Usage: uv run --project ea python ea/pilot/pilot_ea.py
Reads PILOT_FAKE_PORT, PILOT_EVENTS and optionally PILOT_ICE_ADDRESS, plus the EA's own settings
(EA_PORT, SETI_API, ...).
"""

import asyncio
import os
import threading
import time
from typing import Any

import aioice.ice
import uvicorn
from pipecat.services.deepgram.stt import DeepgramSTTService
from pipecat.services.elevenlabs.tts import ElevenLabsTTSService
from services import EventLog, create_fakes

from seti_ea import __main__ as ea_main
from seti_ea import server as ea_server
from seti_ea.seti import SetiClient


class Udp:
    """Drops every datagram the EA sends or receives until the blackout ends."""

    def __init__(self) -> None:
        self.until = 0.0

    def down(self) -> bool:
        return time.monotonic() < self.until

    def blackout(self, secs: float) -> None:
        self.until = time.monotonic() + secs


class Held:
    """The EA's session list and its loop, so the pilot can end a call as the EA does."""

    sessions: Any = None
    loop: asyncio.AbstractEventLoop | None = None

    async def end(self) -> None:
        if self.sessions is None or self.loop is None:
            return
        await asyncio.wrap_future(asyncio.run_coroutine_threadsafe(self.sessions.end(), self.loop))


def patch_udp(udp: Udp) -> None:
    protocol: Any = aioice.ice.StunProtocol
    sent = protocol.send_stun
    received = protocol.datagram_received
    made = protocol.connection_made

    def loopback_only(use_ipv4: bool, use_ipv6: bool) -> list[str]:
        del use_ipv4, use_ipv6
        return ["127.0.0.1"]

    def send_stun(self: Any, message: Any, addr: Any) -> None:
        if not udp.down():
            sent(self, message, addr)

    def datagram_received(self: Any, data: Any, addr: Any) -> None:
        if not udp.down():
            received(self, data, addr)

    def connection_made(self: Any, transport: Any) -> None:
        made(self, transport)
        inner = transport.sendto

        def sendto(data: Any, addr: Any = None) -> None:
            if not udp.down():
                inner(data, addr)

        transport.sendto = sendto

    aioice.ice.get_host_addresses = loopback_only
    protocol.send_stun = send_stun
    protocol.datagram_received = datagram_received
    protocol.connection_made = connection_made


class HeldRequests:
    """Invented held calls the rig adds to what Seti lists as waiting, so the EA announces them."""

    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []

    def hold(self, rows: list[dict[str, Any]]) -> None:
        self.rows = rows


def patch_requests(held: HeldRequests) -> None:
    client: Any = SetiClient
    get = client.get

    async def with_held(self: Any, path: str, params: Any = None) -> Any:
        data = await get(self, path, params)
        if path != "/requests" or not isinstance(data, dict) or not held.rows:
            return data
        return {**data, "permissions": [*(data.get("permissions") or []), *held.rows]}

    client.get = with_held


def patch_services(fake: str) -> None:
    stt: Any = DeepgramSTTService
    tts: Any = ElevenLabsTTSService
    stt_init = stt.__init__
    tts_init = tts.__init__

    def stt_local(self: Any, *args: Any, **kwargs: Any) -> None:
        stt_init(self, *args, **{**kwargs, "base_url": fake})

    def tts_local(self: Any, *args: Any, **kwargs: Any) -> None:
        tts_init(self, *args, **{**kwargs, "url": fake})

    stt.__init__ = stt_local
    tts.__init__ = tts_local


def patch_sessions(held: Held, log: EventLog, advertise: str) -> None:
    """Keeps the session list for /pilot/end and logs each offer and session the EA takes.

    With `advertise`, the answer names that address for the EA's loopback candidates, as an
    emulator reaches this host's loopback at 10.0.2.2.
    """
    sessions: Any = ea_server.Sessions
    offer = sessions.offer
    start = sessions._start
    run = sessions._run

    async def logged_offer(self: Any, request: Any) -> Any:
        current = self.current
        again = current is not None and request.pc_id == current.connection.pc_id
        try:
            answer = await offer(self, request)
        except Exception as e:
            log.add("ea-offer", pc_id=request.pc_id, renegotiating=again, refused=getattr(e, "status", 500))
            raise
        log.add("ea-offer", pc_id=request.pc_id, renegotiating=again, refused=None)
        if advertise:
            answer = {**answer, "sdp": answer["sdp"].replace(" 127.0.0.1 ", f" {advertise} ")}
        return answer

    async def remembered(self: Any, connection: Any, call: Any) -> None:
        held.sessions = self
        held.loop = asyncio.get_running_loop()
        log.add("ea-session-start", pc_id=connection.pc_id)
        await start(self, connection, call)

    async def logged_run(self: Any, connection: Any, call: Any) -> None:
        try:
            await run(self, connection, call)
        finally:
            log.add("ea-session-end", pc_id=connection.pc_id)

    sessions.offer = logged_offer
    sessions._start = remembered
    sessions._run = logged_run


def serve_fakes(port: int, log: EventLog, held: Held, udp: Udp, requests: HeldRequests) -> None:
    app = create_fakes(log, held.end, udp.blackout, requests.hold)
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", ws_max_size=1 << 24)
    server = uvicorn.Server(config)
    threading.Thread(target=lambda: asyncio.run(server.serve()), daemon=True).start()
    deadline = time.monotonic() + 120
    while not server.started:
        if time.monotonic() > deadline:
            raise RuntimeError("the pilot's speech services did not start")
        time.sleep(0.1)


def main() -> None:
    port = int(os.environ["PILOT_FAKE_PORT"])
    log = EventLog(os.environ["PILOT_EVENTS"])
    udp = Udp()
    held = Held()
    patch_udp(udp)
    patch_services(f"ws://127.0.0.1:{port}")
    requests = HeldRequests()
    patch_requests(requests)
    patch_sessions(held, log, os.environ.get("PILOT_ICE_ADDRESS", ""))
    serve_fakes(port, log, held, udp, requests)
    print(f"pilot speech services listening on 127.0.0.1:{port}", flush=True)
    ea_main.main()


if __name__ == "__main__":
    main()
