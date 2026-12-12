"""The EA's provider socket: a unix socket in a folder only this user may enter, where Seti sends it.

It is not the TCP port that Seti's proxy forwards browser calls to, so a process that takes that
port while the EA is down never receives the provider or its key.
"""

import contextlib
import os
import socket
import stat
from collections.abc import Generator
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from loguru import logger

from seti_ea.provider import ProviderError, Supervisor, parse_provider
from seti_ea.server import ApiError, SetiOnly, error_response

PRIVATE_DIR = 0o700
PRIVATE_SOCKET = 0o600
PROBE_SECS = 1.0


class SocketSetupError(Exception):
    """Why the EA cannot serve its provider socket; the EA then runs without it."""


def provider_app(supervisor: Supervisor, token: str) -> FastAPI:
    """`PUT /provider` with the EA's token; it answers no provider or key back."""
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(SetiOnly, token=token)

    @app.exception_handler(ApiError)
    async def api_error(_request: Request, exc: ApiError) -> JSONResponse:
        return error_response(exc.status, exc.title, exc.detail)

    @app.put("/provider")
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
    """Uvicorn on the provider socket. The TCP server handles signals and stops this one; a socket
    it cannot bind leaves `problem` set instead of stopping the EA."""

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
            logger.error(f"EA runs without its provider socket: {self.problem}")
            self.should_exit = True


def socket_server(supervisor: Supervisor, token: str, path: Path) -> SocketServer:
    """The provider socket's server; raises SocketSetupError when its folder or path will not do."""
    prepare_socket(path)
    config = uvicorn.Config(provider_app(supervisor, token), uds=str(path), log_level="warning")
    return SocketServer(config)
