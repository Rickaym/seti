import asyncio
from typing import Any

import pytest
from aiortc import RTCPeerConnection, RTCSessionDescription
from aiortc.mediastreams import AudioStreamTrack
from av import AudioFrame
from fakes import settings
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from test_server import KEYS, client_for

from seti_ea import server
from seti_ea.call import CallRequest
from seti_ea.config import Settings
from seti_ea.conversation import Conversation
from seti_ea.tools import EaTools


def _no_ice_servers(_servers: object) -> list[object]:
    return []


async def _offer(client: Any, body: dict[str, Any]) -> tuple[RTCPeerConnection, Any]:
    """Offers like the browser does, with a microphone track, and connects on a 200."""
    pc = RTCPeerConnection()
    connected = asyncio.Event()

    @pc.on("connectionstatechange")
    def on_state() -> None:
        if pc.connectionState == "connected":
            connected.set()

    pc.addTransceiver(AudioStreamTrack(), direction="sendrecv")
    pc.addTransceiver("video", direction="sendrecv")
    pc.createDataChannel("rtvi")
    await pc.setLocalDescription(await pc.createOffer())
    response = await client.post("/offer", json={"sdp": pc.localDescription.sdp, "type": "offer", **body})
    if response.status_code == 200:
        answer = response.json()
        await pc.setRemoteDescription(RTCSessionDescription(sdp=answer["sdp"], type=answer["type"]))
        async with asyncio.timeout(15):
            await connected.wait()
    return pc, response


async def _heard(connection: SmallWebRTCConnection) -> AudioFrame:
    track = connection.audio_input_track()
    assert track is not None
    async with asyncio.timeout(5):
        frame = await track.recv()
    assert isinstance(frame, AudioFrame)
    return frame


async def test_a_rebuilt_connection_keeps_the_session_and_feeds_its_new_audio(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(server, "to_ice_servers", _no_ice_servers)
    runs: list[SmallWebRTCConnection] = []
    connects: list[str] = []
    reconnected = asyncio.Event()

    async def bot(
        connection: SmallWebRTCConnection,
        _settings: Settings,
        _tools: EaTools,
        _call: CallRequest,
        _conversation: Conversation,
    ) -> None:
        runs.append(connection)

        @connection.event_handler("connected")
        async def on_connected(_connection: SmallWebRTCConnection) -> None:
            connects.append(connection.pc_id)
            if len(connects) > 1:
                reconnected.set()

        await connection.connect()
        await asyncio.Event().wait()

    app = server.create_app(settings(**KEYS), bot=bot)
    sessions: server.Sessions = app.state.sessions
    async with client_for(app) as client:
        first, response = await _offer(client, {})
        first_id = response.json()["pc_id"]
        session = sessions.current
        assert session is not None
        await _heard(session.connection)
        old_pc = session.connection.pc

        second, rebuilt = await _offer(client, {"pc_id": first_id, "restart_pc": True})
        assert rebuilt.status_code == 200, rebuilt.text
        second_id = rebuilt.json()["pc_id"]
        assert second_id != first_id
        assert sessions.current is session
        assert len(runs) == 1
        assert session.connection.pc is not old_pc
        assert old_pc.connectionState == "closed"
        await _heard(session.connection)
        async with asyncio.timeout(5):
            await reconnected.wait()
        assert connects[-1] == second_id

        dropped = asyncio.Event()

        @session.connection.pc.on("connectionstatechange")
        def on_state() -> None:
            if session.connection.pc.connectionState == "closed":
                dropped.set()

        await second.close()
        async with asyncio.timeout(10):
            await dropped.wait()
        third, rejoined = await _offer(client, {"pc_id": second_id, "restart_pc": True})
        assert rejoined.status_code == 200, rejoined.text
        assert sessions.current is session
        assert len(runs) == 1
        await _heard(session.connection)
        second_id = rejoined.json()["pc_id"]

        stale, refused = await _offer(client, {"pc_id": first_id, "restart_pc": True})
        assert refused.status_code == 410
        assert refused.json()["error"]["title"] == "The call ended"
        assert sessions.current is session

        await sessions.end()
        ended, after_end = await _offer(client, {"pc_id": second_id, "restart_pc": True})
        assert after_end.status_code == 410
        assert sessions.current is None

        await sessions.close()
        for pc in (first, second, third, stale, ended):
            await pc.close()
