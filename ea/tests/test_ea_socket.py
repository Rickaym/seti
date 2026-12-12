import asyncio
import socket
import stat
from pathlib import Path
from typing import Any

import httpx
import pytest
from fakes import SETI_TOKEN, settings
from fastapi import FastAPI

from seti_ea.config import Settings
from seti_ea.ea_socket import (
    CurrentApp,
    HealthOnly,
    SocketSetupError,
    prepare_socket,
    socket_app,
)
from seti_ea.provider import SocketState, Supervisor
from seti_ea.run import serve

BODY: dict[str, Any] = {
    "source": "seti",
    "kind": "endpoint",
    "api": "responses",
    "base_url": "https://llm.example.com/v1",
    "host": "llm.example.com",
    "model": "team-deployment",
    "effort": "low",
    "key": "provider-key-0123456789",
}
AUTH = {"Authorization": f"Bearer {SETI_TOKEN}"}


async def no_check(_settings: Settings) -> str | None:
    return None


def client_for(app: Any, token: str = SETI_TOKEN) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://localhost",
        headers={"Authorization": f"Bearer {token}"} if token else {},
    )


def ea_app() -> FastAPI:
    app = FastAPI()

    @app.get("/health")
    async def health() -> dict[str, bool]:
        return {"ok": True}

    @app.get("/tools")
    async def tools() -> dict[str, list[str]]:
        return {"tools": ["list_tasks"]}

    return app


def supervisor() -> Supervisor:
    return Supervisor(settings(), check=no_check, host_check=no_check)


async def test_socket_app_takes_a_provider_only_with_the_ea_token() -> None:
    app = socket_app(supervisor(), SETI_TOKEN, CurrentApp())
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


async def test_socket_app_serves_the_running_app_with_the_token_and_health_without() -> None:
    current = CurrentApp()
    app = socket_app(supervisor(), SETI_TOKEN, current)
    async with client_for(app) as client:
        restarting = await client.get("/tools")
    assert restarting.status_code == 503
    assert restarting.json()["error"]["title"] == "The EA is restarting"
    current.app = ea_app()
    async with client_for(app) as client:
        assert (await client.get("/tools")).json() == {"tools": ["list_tasks"]}
    async with client_for(app, token="") as client:
        assert (await client.get("/tools")).status_code == 401
        assert (await client.get("/health")).json() == {"ok": True}
    async with client_for(app, token="wrong") as client:
        assert (await client.get("/tools")).status_code == 401


async def test_the_tcp_port_answers_health_alone_even_with_the_token() -> None:
    async with client_for(HealthOnly(ea_app())) as client:
        assert (await client.get("/health")).json() == {"ok": True}
        refused = await client.get("/tools")
        assert (await client.put("/provider", json=BODY)).status_code == 404
    assert refused.status_code == 404
    assert refused.json()["error"]["detail"] == "Seti reaches the EA on its unix socket"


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


async def test_serve_answers_the_app_on_its_socket_across_a_restart(tmp_path: Path) -> None:
    socket_path = tmp_path / "run" / "ea.sock"
    built: list[Settings] = []
    answers: list[Any] = []
    done = asyncio.Event()

    def factory(current: Settings, *, ready: asyncio.Event, socket_state: SocketState) -> FastAPI:
        built.append(current)
        return ea_app()

    async def sync(_current: Settings, listening: asyncio.Event) -> None:
        await listening.wait()
        assert stat.S_IMODE(socket_path.stat().st_mode) == 0o600
        transport = httpx.AsyncHTTPTransport(uds=str(socket_path))
        async with httpx.AsyncClient(transport=transport, base_url="http://localhost") as seti:
            answers.append((await seti.get("/tools", headers=AUTH)).json())
            if len(built) == 1:
                await seti.put("/provider", json={**BODY, "api": "chat"}, headers=AUTH)
                return
        done.set()

    base = settings(port=0, provider_socket=socket_path)
    supervisor = Supervisor(base, check=no_check, host_check=no_check)
    serving = asyncio.create_task(serve(base, [], app_factory=factory, sync=sync, supervisor=supervisor))
    await asyncio.wait_for(done.wait(), timeout=10)
    serving.cancel()
    with pytest.raises(asyncio.CancelledError):
        await serving
    assert answers == [{"tools": ["list_tasks"]}, {"tools": ["list_tasks"]}]
    assert [each.provider_source for each in built[:2]] == ["host", "seti"]


async def test_a_websocket_on_the_socket_needs_the_token_too() -> None:
    reached: list[str] = []

    async def inner(scope: Any, _receive: Any, _send: Any) -> None:
        reached.append(scope["path"])

    app = socket_app(supervisor(), SETI_TOKEN, CurrentApp(app=inner))

    async def knock(path: str, headers: list[tuple[bytes, bytes]]) -> list[Any]:
        sent: list[Any] = []

        async def receive() -> dict[str, str]:
            return {"type": "websocket.connect"}

        async def send(message: Any) -> None:
            sent.append(message)

        await app({"type": "websocket", "path": path, "headers": headers}, receive, send)
        return sent

    assert await knock("/tools", []) == [{"type": "websocket.close", "code": 1008}]
    assert await knock("/health", []) == [{"type": "websocket.close", "code": 1008}]
    assert reached == []
    assert await knock("/tools", [(b"authorization", f"Bearer {SETI_TOKEN}".encode())]) == []
    assert reached == ["/tools"]


async def test_the_ea_serves_its_socket_while_another_process_holds_its_health_port(
    tmp_path: Path,
) -> None:
    socket_path = tmp_path / "run" / "ea.sock"
    holder = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    holder.bind(("127.0.0.1", 0))
    holder.listen()
    port = holder.getsockname()[1]
    answers: list[Any] = []
    done = asyncio.Event()

    def factory(_current: Settings, *, ready: asyncio.Event, socket_state: SocketState) -> FastAPI:
        app = ea_app()

        @app.get("/state")
        async def state() -> dict[str, str | None]:
            return {"tcp_problem": socket_state.tcp_problem}

        return app

    async def sync(_current: Settings, listening: asyncio.Event) -> None:
        await listening.wait()
        transport = httpx.AsyncHTTPTransport(uds=str(socket_path))
        async with httpx.AsyncClient(transport=transport, base_url="http://localhost") as seti:
            answers.append((await seti.get("/tools", headers=AUTH)).json())
            answers.append((await seti.get("/state", headers=AUTH)).json())
        done.set()

    base = settings(port=port, provider_socket=socket_path)
    try:
        serving = asyncio.create_task(serve(base, [], app_factory=factory, sync=sync))
        await asyncio.wait_for(done.wait(), timeout=10)
        assert not serving.done()
        serving.cancel()
        with pytest.raises(asyncio.CancelledError):
            await serving
    finally:
        holder.close()
    assert answers[0] == {"tools": ["list_tasks"]}
    assert answers[1]["tcp_problem"].startswith(f"cannot listen on 127.0.0.1:{port}: ")
