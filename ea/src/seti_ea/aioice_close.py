"""Keeps a closed ICE socket quiet after the browser rebuilds its peer connection.

A rebuild closes the old peer connection, and with it the sockets of its ICE agent. A STUN
transaction already in flight keeps its retry timer, and aioice 0.10 then sends on the closed
socket from inside an event loop callback: one traceback per retry in the journal. `install`
makes a closed socket send nothing, so the transaction times out on its own timer, as it would
on a network that lost the packet.
"""

from typing import Any

import aioice.ice
from aioice import stun


def install() -> None:
    """Makes aioice's STUN protocol skip sends once its socket closed; safe to call twice."""
    protocol: Any = aioice.ice.StunProtocol
    if getattr(protocol.send_stun, "seti_quiet", False):
        return
    send = protocol.send_stun

    def send_stun(self: aioice.ice.StunProtocol, message: stun.Message, addr: tuple[str, int]) -> None:
        if self.transport is None or self.transport.is_closing():
            return
        send(self, message, addr)

    send_stun.seti_quiet = True  # type: ignore[attr-defined]
    protocol.send_stun = send_stun
