"""The EA's provider socket: a unix socket in a folder only this user may enter, where Seti sends it.

It is not the TCP port that Seti's proxy forwards browser calls to, so a process that takes that
port while the EA is down never receives the provider or its key.
"""

import contextlib
import os
from collections.abc import Generator
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from seti_ea.provider import ProviderError, Supervisor, parse_provider
from seti_ea.server import ApiError, SetiOnly, error_response

PRIVATE_DIR = 0o700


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


def prepare_socket(path: Path) -> None:
    """Makes the socket's folder this user's alone and clears a socket left from an earlier run."""
    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, PRIVATE_DIR)
    path.unlink(missing_ok=True)


class SocketServer(uvicorn.Server):
    """Uvicorn on the provider socket; the TCP server handles signals and stops this one."""

    @contextlib.contextmanager
    def capture_signals(self) -> Generator[None]:
        yield


def socket_server(supervisor: Supervisor, token: str, path: Path) -> SocketServer:
    prepare_socket(path)
    config = uvicorn.Config(provider_app(supervisor, token), uds=str(path), log_level="warning")
    return SocketServer(config)
