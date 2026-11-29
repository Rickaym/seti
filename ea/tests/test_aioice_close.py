import asyncio
import inspect
from typing import Any
from unittest.mock import MagicMock

import aioice
import aioice.ice
import pytest
from aioice import stun

from seti_ea import aioice_close


@pytest.fixture
def installed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(aioice.ice.StunProtocol, "send_stun", aioice.ice.StunProtocol.send_stun)
    monkeypatch.setattr(stun, "RETRY_RTO", 0.01)
    aioice_close.install()
    aioice_close.install()


def test_the_hook_matches_the_pinned_aioice() -> None:
    assert aioice.__version__ == "0.10.2", "aioice changed: re-check seti_ea/aioice_close.py"
    assert "self.transport.sendto(bytes(message), addr)" in inspect.getsource(aioice.ice.StunProtocol.send_stun)


@pytest.mark.usefixtures("installed")
async def test_a_transaction_on_a_closed_socket_times_out_without_a_traceback() -> None:
    loop = asyncio.get_running_loop()
    errors: list[dict[str, Any]] = []
    loop.set_exception_handler(lambda _loop, context: errors.append(context))
    try:
        transport, protocol = await loop.create_datagram_endpoint(
            lambda: aioice.ice.StunProtocol(MagicMock()), local_addr=("127.0.0.1", 0)
        )
        await protocol.close()
        assert transport.is_closing()
        request = stun.Message(message_method=stun.Method.BINDING, message_class=stun.Class.REQUEST)
        with pytest.raises(stun.TransactionTimeout):
            await protocol.request(request, ("127.0.0.1", 9), retransmissions=2)
        assert protocol.transactions == {}
        assert errors == []
    finally:
        loop.set_exception_handler(None)


@pytest.mark.usefixtures("installed")
async def test_an_open_socket_still_sends() -> None:
    loop = asyncio.get_running_loop()
    received: list[bytes] = []
    _sink, sink_protocol = await loop.create_datagram_endpoint(
        lambda: aioice.ice.StunProtocol(MagicMock()), local_addr=("127.0.0.1", 0)
    )
    sink_protocol.datagram_received = lambda data, _addr: received.append(bytes(data))
    _transport, protocol = await loop.create_datagram_endpoint(
        lambda: aioice.ice.StunProtocol(MagicMock()), local_addr=("127.0.0.1", 0)
    )
    request = stun.Message(message_method=stun.Method.BINDING, message_class=stun.Class.REQUEST)
    protocol.send_stun(request, sink_protocol.transport.get_extra_info("sockname"))
    async with asyncio.timeout(2):
        while not received:
            await asyncio.sleep(0.01)
    assert received == [bytes(request)]
    await protocol.close()
    await sink_protocol.close()
