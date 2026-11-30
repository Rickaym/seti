"""Keeps a call's session through a network drop that outlasts ICE consent, so the page can rebuild.

aiortc closes a peer connection about 30 s after the caller's packets stop, and pipecat then counts
the caller as gone. A train tunnel or a lost Wi-Fi lasts longer than that, and ending the session
there made the page's rebuild start a new conversation. Here a closed connection waits up to
REJOIN_SECS for the page to rebuild it; a hang-up the page announces ends the call at once.
"""

import asyncio
from collections.abc import Awaitable, Callable

from loguru import logger
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.request_handler import SmallWebRTCRequestHandler

REJOIN_SECS = 120.0
HANG_UP = "ea-hang-up"


class RejoinHandler(SmallWebRTCRequestHandler):
    """pipecat's handler, which forgets a connection once it closes; this keeps one to rebuild."""

    def hold(self, connection: SmallWebRTCConnection) -> None:
        """Lets an offer for this connection's id rebuild it instead of starting a new one."""
        self._pcs_map[connection.pc_id] = connection


class Rejoin:
    """Ends the call when the page hung up, or once a dropped page has not rebuilt in time."""

    def __init__(self, end: Callable[[], Awaitable[None]], grace: float = REJOIN_SECS) -> None:
        self._end = end
        self._grace = grace
        self._hung_up = False
        self._waiting: asyncio.Task[None] | None = None

    def hung_up(self) -> None:
        """The page said it is hanging up; its connection closing next ends the call."""
        self._hung_up = True

    async def dropped(self) -> None:
        """The caller's connection closed: a hang-up ends the call, a drop waits for a rebuild."""
        if self._hung_up:
            await self._end()
            return
        if self._waiting is None:
            logger.info(f"EA call dropped; holding it {self._grace:.0f} s for the page to rebuild")
            self._waiting = asyncio.create_task(self._wait())

    def joined(self) -> None:
        """The page rebuilt the connection in time."""
        if self._waiting is not None:
            logger.info("EA call rebuilt after a drop")
            self._waiting.cancel()
            self._waiting = None

    def close(self) -> None:
        if self._waiting is not None:
            self._waiting.cancel()
            self._waiting = None

    async def _wait(self) -> None:
        await asyncio.sleep(self._grace)
        logger.info("EA call ended: the page did not rebuild it after a drop")
        self._waiting = None
        await self._end()
