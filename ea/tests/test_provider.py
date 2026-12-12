import asyncio
import socket
import stat
from pathlib import Path
from typing import Any

import httpx
import pytest
from fakes import SETI_TOKEN, settings
from fastapi import FastAPI
from openai import AsyncOpenAI

from seti_ea.config import Settings, load_settings
from seti_ea.llm import check_chat
from seti_ea.provider import (
    Provider,
    ProviderError,
    SocketState,
    Supervisor,
    apply_provider,
    parse_provider,
)
from seti_ea.provider_socket import SocketSetupError, prepare_socket, provider_app
from seti_ea.redact import secrets_of
from seti_ea.run import ask_for_provider, serve

KEY = "provider-key-0123456789"
BODY: dict[str, Any] = {
    "source": "seti",
    "kind": "endpoint",
    "api": "responses",
    "base_url": "https://llm.example.com/v1",
    "host": "llm.example.com",
    "model": "team-deployment",
    "effort": "low",
    "key": KEY,
}
PROVIDER = Provider("endpoint", "responses", "https://llm.example.com/v1", "team-deployment", "low", KEY)


async def no_check(_settings: Settings) -> str | None:
    return None


def client_for(app: Any, token: str = SETI_TOKEN) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://localhost",
        headers={"Authorization": f"Bearer {token}"} if token else {},
    )


def test_parse_reads_seti_provider_and_host_word() -> None:
    assert parse_provider({"source": "host"}) is None
    provider = parse_provider(BODY)
    assert provider == PROVIDER
    assert KEY not in repr(provider)
    assert parse_provider({**BODY, "kind": "openai", "host": "api.openai.com"}) == Provider(
        "openai", "responses", "", "team-deployment", "low", KEY
    )
    assert (
        parse_provider({**BODY, "base_url": "http://localhost:8080/v1", "host": "localhost:8080"}) is not None
    )


@pytest.mark.parametrize(
    ("base_url", "host"),
    [
        ("https://api.openai.com\\@evil.com/v1", "api.openai.com"),
        ("http://localhost:8080\\@evil.com/v1", "localhost:8080"),
        ("https://llm.example.com/v1", "other.example.com"),
    ],
)
def test_parse_refuses_a_base_url_whose_host_is_not_the_one_seti_checked(base_url: str, host: str) -> None:
    with pytest.raises(ProviderError, match="host Seti checked"):
        parse_provider({**BODY, "base_url": base_url, "host": host})


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"source": "other"}, "source"),
        ({"kind": "local"}, "kind"),
        ({"kind": "openai", "host": "llm.example.com"}, "host"),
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
    base = settings(
        openai_api_key="host-openai-key", text_model="old-chat", think_model="old", think_effort="high"
    )
    assert apply_provider(base, None) is base
    applied = apply_provider(base, parse_provider({**BODY, "kind": "openai", "host": "api.openai.com"}))
    assert applied.provider_source == "seti"
    assert (applied.model, applied.chat_model, applied.think_model) == ("team-deployment",) * 3
    assert (applied.reasoning_effort, applied.think_effort) == ("low", "low")
    assert (applied.llm_api, applied.llm_host) == ("responses", "api.openai.com")
    assert applied.model_api_key == KEY
    assert applied.openai_api_key == "host-openai-key"
    assert KEY in secrets_of(applied)
    assert KEY not in repr(applied)


async def test_offer_restarts_only_on_a_change_and_refuses_with_the_key_scrubbed() -> None:
    supervisor = Supervisor(settings(), check=no_check, host_check=no_check)
    assert (await supervisor.offer(None)).restarting is False
    assert (await supervisor.offer(PROVIDER)).restarting is True
    assert (await supervisor.offer(PROVIDER)).restarting is False
    assert supervisor.take() is True
    assert supervisor.settings.llm_host == "llm.example.com"
    assert supervisor.take() is False

    async def refuse(candidate: Settings) -> str | None:
        return f"{candidate.llm_host} refused key {candidate.model_api_key}"

    refusing = Supervisor(settings(), check=refuse, host_check=no_check)
    with pytest.raises(ProviderError) as refused:
        await refusing.offer(PROVIDER)
    assert "llm.example.com refused" in str(refused.value)
    assert KEY not in str(refused.value)
    assert refusing.pending is None


async def test_going_back_to_the_host_file_is_never_refused() -> None:
    async def broken(_settings: Settings) -> str | None:
        return "api.openai.com refused model x"

    supervisor = Supervisor(settings(), check=no_check, host_check=broken)
    await supervisor.offer(PROVIDER)
    supervisor.take()
    offered = await supervisor.offer(None)
    assert offered.restarting is True
    assert offered.problem == "api.openai.com refused model x"
    supervisor.take()
    assert supervisor.provider is None
    assert KEY not in secrets_of(supervisor.settings)


async def test_offers_run_one_at_a_time_and_the_last_wins() -> None:
    async def slow(_settings: Settings) -> str | None:
        await asyncio.sleep(0.05)
        return None

    supervisor = Supervisor(settings(), check=slow, host_check=no_check)
    other = Provider("endpoint", "chat", "https://llm.example.com/v1", "other", "low", KEY)
    await asyncio.gather(supervisor.offer(PROVIDER), supervisor.offer(other))
    assert supervisor.pending == (other,)


async def test_a_change_during_a_restart_restarts_the_next_server() -> None:
    supervisor = Supervisor(settings(), check=no_check, host_check=no_check)
    await supervisor.offer(PROVIDER)
    stopped: list[bool] = []
    supervisor.serving(lambda: stopped.append(True))
    await asyncio.sleep(0.3)
    assert stopped == [True]


async def test_socket_app_takes_a_provider_only_with_the_ea_token() -> None:
    supervisor = Supervisor(settings(), check=no_check, host_check=no_check)
    app = provider_app(supervisor, SETI_TOKEN)
    async with client_for(app, token="") as client:
        assert (await client.put("/provider", json=BODY)).status_code == 401
    async with client_for(app) as client:
        refused = await client.put("/provider", json={**BODY, "api": "x"})
        taken = await client.put("/provider", json=BODY)
        again = await client.put("/provider", json=BODY)
    assert refused.status_code == 422
    assert refused.json()["error"]["detail"] == "api must be one of chat, responses"
    assert taken.json() == {"restarting": True, "problem": None}
    assert again.json() == {"restarting": False, "problem": None}


def test_the_socket_folder_is_made_private_and_a_dead_socket_cleared(tmp_path: Path) -> None:
    folder = tmp_path / "run"
    folder.mkdir(mode=0o755)
    path = folder / "ea.sock"
    dead = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    dead.bind(str(path))
    dead.close()
    prepare_socket(path)
    assert stat.S_IMODE(folder.stat().st_mode) == 0o700
    assert not path.exists()


def test_prepare_leaves_a_live_socket_and_anything_that_is_not_a_socket(tmp_path: Path) -> None:
    path = tmp_path / "ea.sock"
    path.write_text("not a socket")
    with pytest.raises(SocketSetupError, match="is not a socket"):
        prepare_socket(path)
    assert path.read_text() == "not a socket"
    path.unlink()
    live = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    live.bind(str(path))
    live.listen()
    try:
        with pytest.raises(SocketSetupError, match="another EA listens"):
            prepare_socket(path)
        assert path.exists()
    finally:
        live.close()


async def test_check_chat_reports_a_refusal_and_passes_an_answer() -> None:
    answers = [
        httpx.Response(400, json={"error": {"message": "Unknown model"}}),
        httpx.Response(
            200, json={"id": "1", "object": "chat.completion", "created": 0, "model": "m", "choices": []}
        ),
    ]

    def handle(_request: httpx.Request) -> httpx.Response:
        return answers.pop(0)

    client = AsyncOpenAI(api_key=KEY, http_client=httpx.AsyncClient(transport=httpx.MockTransport(handle)))
    current = apply_provider(
        settings(), Provider("endpoint", "chat", "https://llm.example.com/v1", "m", "none", KEY)
    )
    refused = await check_chat(current, client)
    assert refused is not None
    assert refused.startswith("llm.example.com refused model m at reasoning effort none: ")
    assert "Unknown model" in refused
    assert await check_chat(current, client) is None


def plain_app(_current: Settings, *, ready: asyncio.Event, socket_state: SocketState) -> FastAPI:
    return FastAPI()


async def test_serve_restarts_onto_the_provider_seti_sends_on_its_socket(tmp_path: Path) -> None:
    built: list[Settings] = []
    second = asyncio.Event()
    socket_path = tmp_path / "run" / "ea.sock"

    def factory(current: Settings, *, ready: asyncio.Event, socket_state: SocketState) -> FastAPI:
        built.append(current)
        if len(built) == 2:
            second.set()
        return FastAPI()

    async def sync(_current: Settings, listening: asyncio.Event) -> None:
        await listening.wait()
        if len(built) > 1:
            return
        transport = httpx.AsyncHTTPTransport(uds=str(socket_path))
        async with httpx.AsyncClient(transport=transport, base_url="http://localhost") as seti:
            answer = await seti.put(
                "/provider", json={**BODY, "api": "chat"}, headers={"Authorization": f"Bearer {SETI_TOKEN}"}
            )
        assert answer.json() == {"restarting": True, "problem": None}
        assert stat.S_IMODE(socket_path.stat().st_mode) == 0o600

    supervisor = Supervisor(
        settings(port=0, provider_socket=socket_path), check=no_check, host_check=no_check
    )
    secrets: list[str] = []
    serving = asyncio.create_task(
        serve(
            settings(port=0, provider_socket=socket_path),
            secrets,
            app_factory=factory,
            sync=sync,
            supervisor=supervisor,
        )
    )
    await asyncio.wait_for(second.wait(), timeout=10)
    serving.cancel()
    with pytest.raises(asyncio.CancelledError):
        await serving
    first, after = built[:2]
    assert first.provider_source == "host"
    assert after.provider_source == "seti"
    assert after.llm_host == "llm.example.com"
    assert KEY in secrets
    assert stat.S_IMODE(socket_path.parent.stat().st_mode) == 0o700


async def test_serve_stops_when_seti_keeps_the_host_file_and_it_cannot_run() -> None:
    async def broken(_settings: Settings) -> str | None:
        return "api.openai.com refused model x"

    async def sync(_current: Settings, listening: asyncio.Event) -> None:
        await listening.wait()

    supervisor = Supervisor(settings(port=0), check=no_check, host_check=broken)
    code = await asyncio.wait_for(
        serve(settings(port=0), [], app_factory=plain_app, sync=sync, supervisor=supervisor), timeout=10
    )
    assert code == 1


@pytest.mark.parametrize("where", ["blocked", "long"])
async def test_serve_runs_without_a_socket_it_cannot_set_up(tmp_path: Path, where: str) -> None:
    (tmp_path / "file").write_text("in the way")
    path = tmp_path / "file" / "ea.sock" if where == "blocked" else tmp_path / ("x" * 120) / "ea.sock"
    states: list[SocketState] = []
    up = asyncio.Event()

    def factory(_current: Settings, *, ready: asyncio.Event, socket_state: SocketState) -> FastAPI:
        states.append(socket_state)
        return FastAPI()

    async def sync(_current: Settings, listening: asyncio.Event) -> None:
        await listening.wait()
        up.set()

    serving = asyncio.create_task(
        serve(settings(port=0, provider_socket=path), [], app_factory=factory, sync=sync)
    )
    await asyncio.wait_for(up.wait(), timeout=10)
    await asyncio.sleep(0.2)
    serving.cancel()
    with pytest.raises(asyncio.CancelledError):
        await serving
    assert states[0].path == str(path)
    assert states[0].problem is not None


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


def test_the_socket_path_follows_seti_home_unless_named() -> None:
    base = {"SETI_EA_ENV": "/nonexistent/ea.env"}
    assert load_settings({**base, "SETI_HOME": "/srv/seti"}).provider_socket == Path("/srv/seti/run/ea.sock")
    named = {**base, "SETI_HOME": "/srv/seti", "SETI_EA_SOCKET": "/srv/other.sock"}
    assert load_settings(named).provider_socket == Path("/srv/other.sock")
