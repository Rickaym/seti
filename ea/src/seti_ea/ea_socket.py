"""The EA's socket: a unix socket in a folder only this user may enter, the one way Seti reaches it.

Seti sends every request there with the EA's token: the provider, health, tools, prompt, signalling,
chat and the call. The EA's TCP port answers only its token-less health, so a process that takes
that port while the EA is down never receives the token or the provider's key.
"""

import contextlib
import os
import socket
import stat
from collections.abc import Generator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from loguru import logger
from starlette.types import ASGIApp, Receive, Scope, Send

from seti_ea.provider import ProviderError, Supervisor, parse_provider
from seti_ea.server import OPEN_PATHS, ApiError, SetiOnly, error_response

PRIVATE_DIR = 0o700
PRIVATE_SOCKET = 0o600
PROBE_SECS = 1.0
PROVIDER_PATH = "/provider"


class SocketSetupError(Exception):
    """Why the EA cannot serve its socket; the EA then runs without it and says why in its health."""


@dataclass
class CurrentApp:
    """The EA's app the server runs now; None while it starts or restarts on another provider."""

    app: ASGIApp | None = None


class HealthOnly:
    """The EA's TCP port: its token-less health and nothing else, since Seti uses the socket."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "lifespan" or (scope["type"] == "http" and scope["path"] in OPEN_PATHS):
            await self.app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        response = error_response(404, "Not found", "Seti reaches the EA on its unix socket")
        await response(scope, receive, send)


def provider_app(supervisor: Supervisor) -> FastAPI:
    """`PUT /provider`; it answers no provider or key back."""
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(ApiError)
    async def api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return error_response(exc.status, exc.title, exc.detail)

    @app.put(PROVIDER_PATH)
    async def provider(request: Request) -> dict[str, Any]:
        try:
            body = await request.json()
        except ValueError as e:
            raise ApiError(400, "The body is not JSON") from e
        if not isinstance(body, dict):
            raise ApiError(400, "The body is not a JSON object")
        try:
            offered = await supervisor.offer(parse_provider(body))
        except ProviderError as e:
            raise ApiError(422, "The EA cannot use this provider", str(e)) from e
        return {"restarting": offered.restarting, "problem": offered.problem}

    return app


def socket_app(supervisor: Supervisor, token: str, current: CurrentApp) -> ASGIApp:
    """The provider route, and every other route of the app the server runs now, with the token."""
    provider = provider_app(supervisor)

    async def route(scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            return
        if scope["path"] == PROVIDER_PATH:
            await provider(scope, receive, send)
            return
        app = current.app
        if app is None:
            response = error_response(503, "The EA is restarting", "Ask again in a few seconds")
            await response(scope, receive, send)
            return
        await app(scope, receive, send)

    return SetiOnly(route, token=token)


def _listening(path: Path) -> bool:
    probe = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    probe.settimeout(PROBE_SECS)
    try:
        probe.connect(str(path))
    except OSError:
        return False
    finally:
        probe.close()
    return True


def prepare_socket(path: Path) -> None:
    """Makes the socket's folder this user's alone and clears a socket an earlier EA left.

    Only a socket nothing listens on is removed, so a second EA never takes over a live one's.
    """
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(path.parent, PRIVATE_DIR)
        info = path.lstat()
    except FileNotFoundError:
        return
    except OSError as e:
        raise SocketSetupError(f"cannot make {path.parent} this user's alone: {e.strerror}") from e
    if not stat.S_ISSOCK(info.st_mode):
        raise SocketSetupError(f"{path} is there and is not a socket")
    if _listening(path):
        raise SocketSetupError(f"another EA listens on {path}")
    path.unlink()


class SocketServer(uvicorn.Server):
    """Uvicorn on the EA's socket. The TCP server handles signals and stops this one; a socket it
    cannot bind leaves `problem` set instead of stopping the EA."""

    problem: str | None = None

    @contextlib.contextmanager
    def capture_signals(self) -> Generator[None]:
        yield

    async def startup(self, sockets: list[socket.socket] | None = None) -> None:
        path = str(self.config.uds)
        try:
            await super().startup(sockets)
            os.chmod(path, PRIVATE_SOCKET)
        except (OSError, SystemExit) as e:
            self.problem = f"cannot listen on {path}: {e}"
            logger.error(f"EA runs without its socket, so Seti cannot reach it: {self.problem}")
            self.should_exit = True


def socket_server(supervisor: Supervisor, token: str, path: Path, current: CurrentApp) -> SocketServer:
    """The socket's server; raises SocketSetupError when its folder or path will not do."""
    prepare_socket(path)
    app = socket_app(supervisor, token, current)
    config = uvicorn.Config(app, uds=str(path), log_level="warning", lifespan="off")
    return SocketServer(config)
