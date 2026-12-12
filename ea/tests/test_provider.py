import asyncio
from typing import Any

import httpx
import pytest
from fakes import SETI_TOKEN, settings
from fastapi import FastAPI

from seti_ea import server
from seti_ea.config import Settings
from seti_ea.provider import Provider, ProviderError, Supervisor, apply_provider, parse_provider
from seti_ea.redact import secrets_of
from seti_ea.run import ask_for_provider, serve

KEY = "provider-key-0123456789"
BODY: dict[str, Any] = {
    "source": "seti",
    "kind": "endpoint",
    "api": "responses",
    "base_url": "https://llm.example.com/v1",
    "model": "team-deployment",
    "effort": "low",
    "key": KEY,
}


async def no_check(_settings: Settings) -> str | None:
    return None


def client_for(app: Any, token: str = SETI_TOKEN) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://127.0.0.1:3007",
        headers={"Authorization": f"Bearer {token}"} if token else {},
    )


def test_parse_reads_seti_provider_and_host_word() -> None:
    assert parse_provider({"source": "host"}) is None
    provider = parse_provider(BODY)
    assert provider == Provider(
        "endpoint", "responses", "https://llm.example.com/v1", "team-deployment", "low", KEY
    )
    assert KEY not in repr(provider)
    assert parse_provider({**BODY, "kind": "openai"}) == Provider(
        "openai", "responses", "", "team-deployment", "low", KEY
    )


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"source": "other"}, "source"),
        ({"kind": "local"}, "kind"),
        ({"api": "completions"}, "api"),
        ({"effort": "max"}, "effort"),
        ({"base_url": "ftp://llm.example.com"}, "base_url"),
        ({"key": ""}, "key"),
        ({"model": 5}, "model"),
    ],
)
def test_parse_refuses_bad_fields(change: dict[str, Any], reason: str) -> None:
    with pytest.raises(ProviderError, match=reason):
        parse_provider({**BODY, **change})


def test_apply_moves_every_model_setting_and_keeps_the_host_openai_key() -> None:
    base = settings(openai_api_key="host-openai-key", text_model="old-chat", think_model="old-think")
    assert apply_provider(base, None) is base
    applied = apply_provider(base, parse_provider({**BODY, "kind": "openai"}))
    assert applied.provider_source == "seti"
    assert (applied.model, applied.chat_model, applied.think_model) == ("team-deployment",) * 3
    assert (applied.llm_api, applied.reasoning_effort, applied.llm_host) == (
        "responses",
        "low",
        "api.openai.com",
    )
    assert applied.model_api_key == KEY
    assert applied.openai_api_key == "host-openai-key"
    assert KEY in secrets_of(applied)
    assert KEY not in repr(applied)


async def test_offer_restarts_only_on_a_change_and_refuses_with_the_key_scrubbed() -> None:
    supervisor = Supervisor(settings(), check=no_check)
    provider = parse_provider(BODY)
    assert await supervisor.offer(None) is False
    assert await supervisor.offer(provider) is True
    assert await supervisor.offer(provider) is False
    assert supervisor.take() is True
    assert supervisor.settings.llm_host == "llm.example.com"
    assert supervisor.take() is False

    async def refuse(candidate: Settings) -> str | None:
        return f"{candidate.llm_host} refused key {candidate.model_api_key}"

    refusing = Supervisor(settings(), check=refuse)
    with pytest.raises(ProviderError) as refused:
        await refusing.offer(provider)
    assert "llm.example.com refused" in str(refused.value)
    assert KEY not in str(refused.value)
    assert refusing.pending is None


async def test_route_takes_a_provider_only_with_the_ea_token() -> None:
    supervisor = Supervisor(settings(), check=no_check)
    stopped: list[bool] = []
    supervisor.serving(lambda: stopped.append(True))
    app = server.create_app(settings(), supervisor=supervisor)
    async with client_for(app, token="") as client:
        assert (await client.put("/provider", json=BODY)).status_code == 401
    async with client_for(app) as client:
        refused = await client.put("/provider", json={**BODY, "api": "x"})
        taken = await client.put("/provider", json=BODY)
        again = await client.put("/provider", json=BODY)
    assert refused.status_code == 422
    assert taken.json() == {"restarting": True}
    assert again.json() == {"restarting": False}
    await asyncio.sleep(0.3)
    assert stopped == [True]


async def test_route_is_absent_without_a_supervisor() -> None:
    app = server.create_app(settings())
    async with client_for(app) as client:
        assert (await client.put("/provider", json=BODY)).status_code == 404


async def test_serve_restarts_onto_the_provider_seti_sends_on_start() -> None:
    built: list[tuple[Settings, asyncio.Event]] = []
    supervisors: list[Supervisor] = []
    second = asyncio.Event()

    def factory(current: Settings, *, supervisor: Supervisor, ready: asyncio.Event) -> FastAPI:
        supervisors.append(supervisor)
        built.append((current, ready))
        if len(built) == 2:
            second.set()
        return FastAPI()

    async def sync(_current: Settings, listening: asyncio.Event) -> None:
        await listening.wait()
        await supervisors[0].offer(parse_provider({**BODY, "api": "chat"}))

    secrets: list[str] = []
    serving = asyncio.create_task(serve(settings(port=0), secrets, app_factory=factory, sync=sync))
    await asyncio.wait_for(second.wait(), timeout=10)
    serving.cancel()
    with pytest.raises(asyncio.CancelledError):
        await serving
    (first, first_ready), (after, after_ready) = built
    assert first.provider_source == "host"
    assert not first_ready.is_set()
    assert after.provider_source == "seti"
    assert after.llm_host == "llm.example.com"
    assert after_ready.is_set()
    assert KEY in secrets


async def test_ask_for_provider_posts_once_with_the_ea_token() -> None:
    seen: list[bytes] = []

    async def answer(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        seen.append(await reader.readuntil(b"\r\n\r\n"))
        body = b'{"data":{"state":"unchanged","detail":null}}'
        head = f"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {len(body)}\r\n\r\n"
        writer.write(head.encode() + body)
        await writer.drain()
        writer.close()

    seti = await asyncio.start_server(answer, "127.0.0.1", 0)
    port = seti.sockets[0].getsockname()[1]
    listening = asyncio.Event()
    listening.set()
    async with seti:
        await ask_for_provider(settings(seti_api=f"http://127.0.0.1:{port}"), listening)
    assert len(seen) == 1
    assert seen[0].startswith(b"POST /api/ea/provider/sync ")
    assert f"Bearer {SETI_TOKEN}".encode() in seen[0]
