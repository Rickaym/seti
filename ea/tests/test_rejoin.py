import asyncio

from seti_ea.rejoin import Rejoin


class Ends:
    def __init__(self) -> None:
        self.count = 0

    async def end(self) -> None:
        self.count += 1


async def test_a_hang_up_ends_the_call_at_once() -> None:
    ends = Ends()
    rejoin = Rejoin(ends.end, grace=10)
    rejoin.hung_up()
    await rejoin.dropped()
    assert ends.count == 1


async def test_a_drop_waits_for_the_page_and_a_rebuild_keeps_the_call() -> None:
    ends = Ends()
    rejoin = Rejoin(ends.end, grace=0.2)
    await rejoin.dropped()
    await asyncio.sleep(0.05)
    rejoin.joined()
    await asyncio.sleep(0.3)
    assert ends.count == 0


async def test_a_drop_with_no_rebuild_ends_the_call_after_the_grace() -> None:
    ends = Ends()
    rejoin = Rejoin(ends.end, grace=0.05)
    await rejoin.dropped()
    await rejoin.dropped()
    await asyncio.sleep(0.2)
    assert ends.count == 1
    rejoin.close()
